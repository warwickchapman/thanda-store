import { NextResponse } from "next/server";
import pool from "@/lib/db";
import { currentUser } from "@/lib/auth/server";
import { ensureAuthSchema } from "@/lib/auth/schema";
import { victronStockSku } from "@/lib/victron-sku";
import {
  predecessorSkusForFamily,
  victronSkuFamilyResolver,
} from "@/lib/victron-sku-family.mjs";
import { backorderQuantityAfterInbound } from "@/lib/victron-order-sync.mjs";
import { getDataHealth } from "@/lib/data-freshness";
import { supplierStockObservation } from "@/lib/data-freshness.mjs";
import { isVictron120VOnly } from "@/lib/victron-voltage.mjs";
import {
  REPLENISHMENT_POLICY,
  replenishmentFamilyStocks,
  replenishmentRecommendation,
  replenishmentSourceKnown,
} from "@/lib/victron-replenishment.mjs";

const SALES_WINDOWS = REPLENISHMENT_POLICY.salesWindows;

type Succession = { predecessor_sku: string; successor_sku: string };
type ProductRow = {
  sku: string;
  name: string;
  price: string | number;
  stock_on_hand: string | number | null;
  details: Record<string, unknown>;
  price_break_qty: string | number | null;
  price_break_price: string | number | null;
};
type SaleRow = {
  sku: string;
  sales_30: string | number;
  sales_90: string | number;
  last_sold_at: string | null;
};
type InboundRow = {
  order_number: string;
  sku: string;
  quantity: string | number;
};
type AgedUnreceivedShipmentRow = {
  order_number: string;
  shipment_date: string;
  working_days: string | number;
  outstanding_units: string | number;
};
type MinimumRow = { sku: string; minimum_stock: string | number };
type NoteRow = { sku: string; note: string };
type ProvisionalRow = {
  sku: string;
  quantity: string | number;
  uploaded_at: string;
};
type AcceptedQuoteRow = {
  quote_id: string;
  quote_number: string;
  contact_name: string;
  reference: string;
  sku: string;
  description: string;
  quantity: string | number;
};
type AcceptedQuoteStateRow = {
  last_successful_sync_at: string | null;
  last_error: string | null;
  last_stats: Record<string, number> | null;
};

export async function GET() {
  const user = await currentUser();
  if (!user || user.role !== "admin")
    return NextResponse.json(
      { error: "Admin access required" },
      { status: 403 },
    );
  await ensureAuthSchema();
  try {
    const [
      products,
      sales,
      inbound,
      backorders,
      minimums,
      notes,
      provisional,
      acceptedQuotes,
      acceptedQuoteState,
      successions,
      agedUnreceivedShipments,
      dataHealth,
    ] = await Promise.all([
      pool.query<ProductRow>(`
        SELECT sku, name, price, stock_on_hand, details,
          NULLIF(details->>'priceBreakQty', '')::numeric AS price_break_qty,
          NULLIF(details->>'priceBreakPrice', '')::numeric AS price_break_price
        FROM products WHERE supplier = 'victron' AND COALESCE((details->>'hidden')::boolean, false) = false
          AND (NULLIF(details->>'purchasingRetiredReason','') IS NULL OR details->>'purchasingRetirementOverride'='true')
      `),
      pool.query<SaleRow>(`
        SELECT UPPER(sku) AS sku,
          COALESCE(SUM(quantity) FILTER (WHERE invoice_date >= CURRENT_DATE - INTERVAL '${SALES_WINDOWS.recent} days'), 0) AS sales_30,
          COALESCE(SUM(quantity), 0) AS sales_90,
          MAX(invoice_date)::text AS last_sold_at
        FROM xero_sales_invoice_lines
        WHERE invoice_date >= CURRENT_DATE - INTERVAL '${SALES_WINDOWS.baseline} days'
        GROUP BY UPPER(sku)
      `),
      pool.query<InboundRow>(`
        SELECT inbound.supplier_order_number AS order_number,
          UPPER(line.sku) AS sku,
          SUM(line.ordered_quantity - line.received_quantity) AS quantity
        FROM supplier_inbound_order_lines line
        JOIN supplier_inbound_orders inbound ON inbound.id = line.inbound_order_id
        WHERE inbound.supplier = 'victron' AND inbound.status = 'open' AND inbound.source = 'inbound' AND line.is_stock_item = true
        GROUP BY inbound.supplier_order_number, UPPER(line.sku)
      `),
      pool.query<InboundRow>(`
        SELECT line.order_number, UPPER(line.sku) AS sku, SUM(line.quantity) AS quantity
        FROM victron_provisional_backorder_order_lines line
        LEFT JOIN victron_backorder_ignored_lines ignored
          ON ignored.order_number = line.order_number AND ignored.sku = line.sku
        WHERE ignored.sku IS NULL
        GROUP BY line.order_number, UPPER(line.sku)
      `),
      pool.query<MinimumRow>(
        "SELECT UPPER(sku) AS sku, minimum_stock FROM victron_stock_minima",
      ),
      pool.query<NoteRow>(
        "SELECT UPPER(sku) AS sku, note FROM victron_replenishment_notes",
      ),
      pool.query<ProvisionalRow>(
        "SELECT UPPER(sku) AS sku, quantity, uploaded_at::text FROM victron_provisional_cart_lines",
      ),
      pool.query<AcceptedQuoteRow>(`
        SELECT quote.quote_id, quote.quote_number, quote.contact_name, quote.reference,
          UPPER(line.sku) AS sku, line.description, line.quantity
        FROM xero_accepted_quote_lines line
        JOIN xero_accepted_quotes quote ON quote.quote_id = line.quote_id
        WHERE quote.reservation_eligible = true
        ORDER BY quote.quote_date DESC, quote.quote_number, line.line_key
      `),
      pool.query<AcceptedQuoteStateRow>(`
        SELECT last_successful_sync_at::text, last_error, last_stats
        FROM xero_accepted_quote_sync_state WHERE id = true
      `),
      pool
        .query<Succession>(
          "SELECT predecessor_sku, successor_sku FROM victron_sku_successions",
        )
        .catch((error: { code?: string }) => {
          if (error.code === "42P01") return { rows: [] as Succession[] };
          throw error;
        }),
      pool.query<AgedUnreceivedShipmentRow>(`
        SELECT
          inbound.supplier_order_number AS order_number,
          shipment.shipping_date::text AS shipment_date,
          age.working_days,
          outstanding.outstanding_units
        FROM supplier_inbound_orders inbound
        JOIN LATERAL (
          SELECT MIN(invoice.shipping_date) AS shipping_date
          FROM victron_shipment_invoices invoice
          WHERE invoice.order_number = inbound.supplier_order_number
        ) shipment ON shipment.shipping_date IS NOT NULL
        JOIN LATERAL (
          SELECT COUNT(*)::integer AS working_days
          FROM generate_series(
            shipment.shipping_date + 1,
            CURRENT_DATE,
            INTERVAL '1 day'
          ) AS calendar(day)
          WHERE EXTRACT(ISODOW FROM calendar.day) BETWEEN 1 AND 5
        ) age ON age.working_days > 3
        JOIN LATERAL (
          SELECT COALESCE(SUM(line.ordered_quantity - line.received_quantity), 0) AS outstanding_units
          FROM supplier_inbound_order_lines line
          WHERE line.inbound_order_id = inbound.id
            AND line.is_stock_item = true
        ) outstanding ON outstanding.outstanding_units > 0
        WHERE inbound.supplier = 'victron'
          AND inbound.source = 'inbound'
          AND inbound.status = 'open'
        ORDER BY shipment.shipping_date, inbound.supplier_order_number
      `),
      getDataHealth({ includeInventoryScope: true }),
    ]);
    // Source observations are read locally. Viewing or reloading this report
    // makes no supplier or Xero request and never turns a missing input into 0.
    // Voltage belongs to the literal basket SKU, not its replacement family.
    // One bounded local read covers the saved basket and its R packaging aliases.
    const cartCodes = [...new Set(provisional.rows.flatMap((row) => {
      const article = victronStockSku(row.sku);
      return [row.sku, article, `${article}R`];
    }))];
    const cartEvidence = cartCodes.length ? await pool.query<{ product: { sku: string } }>(`
      SELECT product FROM victron_catalogue_evidence evidence
      CROSS JOIN LATERAL jsonb_array_elements(evidence.products) product
      WHERE evidence.id = true AND UPPER(product->>'sku') = ANY($1::text[])
    `, [cartCodes]).catch((error: { code?: string }) => {
      if (error.code === "42P01") return { rows: [] };
      throw error;
    }) : { rows: [] };
    const supplierBySku = new Map(cartEvidence.rows.map(({ product }) => [product.sku.toUpperCase(), product]));
    const storeBySku = new Map(products.rows.map((product) => [product.sku.toUpperCase(), product]));
    const cart120V = new Set(provisional.rows.filter((row) => {
      const article = victronStockSku(row.sku);
      const alias = row.sku === article ? `${article}R` : article;
      const product = supplierBySku.get(row.sku) || storeBySku.get(row.sku)
        || supplierBySku.get(alias) || storeBySku.get(alias);
      return product && isVictron120VOnly(product);
    }).map((row) => row.sku));
    const sourceFor = (id: string) => dataHealth.sources.find((source) => source.id === id);
    const salesKnown = replenishmentSourceKnown(sourceFor("sales"));
    const ordersKnown = replenishmentSourceKnown(sourceFor("victron-orders"));
    const quotesKnown = replenishmentSourceKnown(sourceFor("accepted-quotes"));
    const sharedPlanningIssues = dataHealth.sources.filter((source) =>
      ["sales", "victron-orders", "accepted-quotes"].includes(source.id) && source.status !== "current",
    );
    const localStockState = sourceFor("thanda");
    const supplierStockState = sourceFor("victron");
    const inventoryScope = dataHealth.inventoryScope;
    if (!inventoryScope) throw new Error("Local inventory scope is unavailable.");
    const stockByFamily = replenishmentFamilyStocks(inventoryScope.stockProducts, successions.rows, {
      checkedAt: dataHealth.checkedAt,
      staleAfterMinutes: localStockState?.staleAfterMinutes || 120,
      inventoryScope: inventoryScope.articles,
    });
    const resolveFamily = victronSkuFamilyResolver(successions.rows);
    const predecessorSkus = new Set(
      successions.rows.map((row) => victronStockSku(row.predecessor_sku)),
    );
    const notesBySku = new Map(
      notes.rows.map((row) => [
        resolveFamily(victronStockSku(row.sku)),
        row.note,
      ]),
    );
    const groups = new Map<
      string,
      {
        products: ProductRow[];
        sales30: number;
        sales90: number;
        inbound: number;
        backorder: number;
        backorderCoverage: number;
        provisional: number;
        cart120VSkus: string[];
        reserved: number;
        acceptedQuoteLines: Array<{
          quoteId: string;
          quoteNumber: string;
          contactName: string;
          reference: string;
          quantity: number;
        }>;
        minimumStock: number;
        lastSoldAt: string | null;
      }
    >();
    const groupFor = (sku: string) => {
      const family = resolveFamily(victronStockSku(sku));
      const group = groups.get(family) || {
        products: [],
        sales30: 0,
        sales90: 0,
        inbound: 0,
        backorder: 0,
        backorderCoverage: 0,
        provisional: 0,
        cart120VSkus: [],
        reserved: 0,
        acceptedQuoteLines: [],
        minimumStock: 0,
        lastSoldAt: null,
      };
      groups.set(family, group);
      return group;
    };
    for (const product of products.rows)
      groupFor(product.sku).products.push(product);
    for (const row of sales.rows) {
      const group = groupFor(row.sku);
      group.sales30 += Number(row.sales_30) || 0;
      group.sales90 += Number(row.sales_90) || 0;
      if (
        !group.lastSoldAt ||
        (row.last_sold_at && row.last_sold_at > group.lastSoldAt)
      )
        group.lastSoldAt = row.last_sold_at;
    }
    const inboundByOrderFamily = new Map<string, number>();
    for (const row of inbound.rows) {
      const family = resolveFamily(victronStockSku(row.sku));
      const quantity = Number(row.quantity) || 0;
      groupFor(row.sku).inbound += quantity;
      const key = `${row.order_number}:${family}`;
      inboundByOrderFamily.set(
        key,
        (inboundByOrderFamily.get(key) || 0) + quantity,
      );
    }
    for (const row of backorders.rows) {
      const family = resolveFamily(victronStockSku(row.sku));
      const key = `${row.order_number}:${family}`;
      const inboundOverlap = inboundByOrderFamily.get(key) || 0;
      const backorder = Number(row.quantity) || 0;
      const effectiveBackorder = backorderQuantityAfterInbound(
        backorder,
        inboundOverlap,
      );
      const group = groupFor(row.sku);
      group.backorder += backorder;
      group.backorderCoverage += effectiveBackorder;
      inboundByOrderFamily.set(key, Math.max(0, inboundOverlap - backorder));
    }
    for (const row of provisional.rows) {
      const group = groupFor(row.sku);
      group.provisional += Number(row.quantity) || 0;
      if (cart120V.has(row.sku)) group.cart120VSkus.push(row.sku);
    }
    for (const row of acceptedQuotes.rows) {
      const group = groupFor(row.sku);
      const quantity = Number(row.quantity) || 0;
      group.reserved += quantity;
      group.acceptedQuoteLines.push({
        quoteId: row.quote_id,
        quoteNumber: row.quote_number,
        contactName: row.contact_name,
        reference: row.reference,
        quantity,
      });
    }
    for (const row of minimums.rows) {
      const group = groupFor(row.sku);
      // A replacement family should carry one floor, not accumulate stock for
      // both obsolete and current article numbers.
      group.minimumStock = Math.max(
        group.minimumStock,
        Number(row.minimum_stock) || 0,
      );
    }
    const unmatchedQuoteLines = acceptedQuotes.rows.filter((row) =>
      !groups.get(resolveFamily(victronStockSku(row.sku)))?.products.length && /victron/i.test(row.description),
    );
    const planningWarnings = unmatchedQuoteLines.length
      ? [`${unmatchedQuoteLines.length} Victron accepted quote line${unmatchedQuoteLines.length === 1 ? " is" : "s are"} unmatched. Reservations may be incomplete; review the quote lines below.`]
      : [];
    const overdueOrders = new Set(agedUnreceivedShipments.rows.map((row) => row.order_number));
    const overdueFamilies = new Set(inbound.rows
      .filter((row) => overdueOrders.has(row.order_number))
      .map((row) => resolveFamily(victronStockSku(row.sku))));

    const items = [...groups.entries()]
      .flatMap(([family, group]) => {
        if (
          !group.products.length ||
          (group.sales90 <= 0 &&
            group.minimumStock <= 0 &&
            group.provisional <= 0 &&
            group.reserved <= 0 &&
            group.inbound <= 0 &&
            group.backorder <= 0)
        )
          return [];
        const currentProduct = [...group.products].sort(
          (left, right) =>
            Number(predecessorSkus.has(victronStockSku(left.sku))) -
              Number(predecessorSkus.has(victronStockSku(right.sku))) ||
            Number(left.sku.toUpperCase().endsWith("R")) -
              Number(right.sku.toUpperCase().endsWith("R")) ||
            left.sku.localeCompare(right.sku),
        )[0];
        const stock = stockByFamily.get(family);
        const localStock = stock?.localStock ?? null;
        const supplierObservation = supplierStockObservation(currentProduct);
        const supplierStock = supplierObservation.quantity;
        const reviewReasons: string[] = [];
        const itemReviewReasons: string[] = [];
        if (!inventoryScope.complete) {
          const scopeWarning = inventoryScope.reason || "Inventory requirements could not be confirmed. Open Data health for source recovery steps.";
          reviewReasons.push(scopeWarning);
          itemReviewReasons.push(scopeWarning);
        }
        if (!salesKnown || !ordersKnown || !quotesKnown)
          itemReviewReasons.push(`Suggested cannot be calculated: ${[!salesKnown && "sales", !ordersKnown && "inbound/backorders", !quotesKnown && "accepted quotes"].filter(Boolean).join(", ")} quantities are unknown. Open Data health for source recovery steps.`);
        if (localStock === null)
          itemReviewReasons.push(`Thanda stock unknown for ${stock?.missingSkus.join(", ") || currentProduct.sku}. Check the Xero item and stock tracking in Data health.`);
        if (supplierStock === null)
          itemReviewReasons.push("Supplier availability is unknown for this item. Check its E-Order listing before ordering.");
        if (overdueFamilies.has(family))
          itemReviewReasons.push("This item has an overdue inbound balance. Review Inbound and confirm only quantities physically received and captured in Xero.");
        if (localStock === null)
          reviewReasons.push(`Thanda stock unknown for ${stock?.missingSkus.join(", ") || currentProduct.sku}.`);
        if (stock?.staleSkus.length)
          reviewReasons.push(`Thanda stock is overdue for ${stock.staleSkus.join(", ")}.`);
        if (["failed", "partial"].includes(localStockState?.lastRunStatus || ""))
          reviewReasons.push("The last Thanda stock sync did not complete; retained stock needs review.");
        if (supplierStock === null)
          reviewReasons.push("Supplier stock is unknown; confirm availability before ordering.");
        else if (
          supplierObservation.observedAt &&
          Date.parse(dataHealth.checkedAt) - Date.parse(supplierObservation.observedAt) >
            (supplierStockState?.staleAfterMinutes || 180) * 60_000
        )
          reviewReasons.push("Supplier stock is overdue; confirm availability before ordering.");
        if (["failed", "partial"].includes(supplierStockState?.lastRunStatus || ""))
          reviewReasons.push("The last supplier sync did not complete; retained availability needs review.");
        if (overdueFamilies.has(family))
          reviewReasons.push("An overdue shipment is still counted as inbound. Confirm receipt and check Xero stock before ordering.");
        const recommendation = replenishmentRecommendation({
          sales30: salesKnown ? group.sales30 : null,
          sales90: salesKnown ? group.sales90 : null,
          localStock,
          inbound: ordersKnown ? group.inbound : null,
          backorderCoverage: ordersKnown ? group.backorderCoverage : null,
          reserved: quotesKnown ? group.reserved : null,
          provisional: group.provisional,
          minimumStock: group.minimumStock,
        });
        const confidence = recommendation.suggestedOrder === null
          ? "unavailable"
          : reviewReasons.length || sharedPlanningIssues.length || planningWarnings.length ? "provisional" : "current";
        return [
          {
            family,
            sku: currentProduct.sku,
            name: currentProduct.name,
            sales30: salesKnown ? group.sales30 : null,
            sales90: salesKnown ? group.sales90 : null,
            localStock,
            knownLocalStock: stock?.knownStock ?? null,
            catalogueOnlySkus: stock?.catalogueOnlySkus || [],
            localStockObservedAt: stock?.observedAt || null,
            inbound: ordersKnown ? group.inbound : null,
            backorder: ordersKnown ? group.backorder : null,
            provisional: group.provisional,
            cart120VSkus: group.cart120VSkus,
            reserved: quotesKnown ? group.reserved : null,
            acceptedQuoteLines: group.acceptedQuoteLines,
            supplierStock,
            unitPrice: Number(currentProduct.price) || 0,
            priceBreakQty: Number(currentProduct.price_break_qty) || null,
            priceBreakPrice:
              currentProduct.price_break_price === null
                ? null
                : Number(currentProduct.price_break_price),
            minimumStock: group.minimumStock,
            predecessorSkus: predecessorSkusForFamily(successions.rows, family),
            note: notesBySku.get(family) || null,
            ...recommendation,
            confidence,
            reviewReasons,
            itemReviewReasons,
            lastSoldAt: group.lastSoldAt,
          },
        ];
      })
      .sort(
        (left, right) =>
          (right.suggestedOrder ?? -1) - (left.suggestedOrder ?? -1) ||
          (right.dailyDemand ?? -1) - (left.dailyDemand ?? -1) ||
          left.sku.localeCompare(right.sku),
      );
    return NextResponse.json({
      items,
      dataHealth: {
        checkedAt: dataHealth.checkedAt,
        sources: dataHealth.sources.filter((source) =>
          ["thanda", "victron", "sales", "victron-orders", "accepted-quotes"].includes(source.id),
        ),
        sourceIssues: dataHealth.sources.filter((source) =>
          ["thanda", "victron", "sales", "victron-orders", "accepted-quotes"].includes(source.id) && source.status !== "current",
        ),
        warnings: planningWarnings,
        provisionalCount: items.filter((item) => item.confidence === "provisional").length,
        unavailableCount: items.filter((item) => item.confidence === "unavailable").length,
      },
      provisionalCart: {
        lineCount: provisional.rows.length,
        uploadedAt: provisional.rows[0]?.uploaded_at || null,
        unmatchedLines: provisional.rows
          .filter((row) => groupFor(row.sku).products.length === 0)
          .map((row) => ({
            sku: row.sku,
            quantity: Number(row.quantity) || 0,
            is120V: cart120V.has(row.sku),
          })),
      },
      acceptedQuotes: {
        lastSuccessfulSyncAt:
          acceptedQuoteState.rows[0]?.last_successful_sync_at || null,
        lastError: acceptedQuoteState.rows[0]?.last_error || null,
        stats: acceptedQuoteState.rows[0]?.last_stats || {},
        unmatchedLines: unmatchedQuoteLines
          .map((row) => ({
            quoteNumber: row.quote_number,
            sku: row.sku,
            quantity: Number(row.quantity) || 0,
          })),
      },
      agedUnreceivedShipments: agedUnreceivedShipments.rows.map((shipment) => ({
        orderNumber: shipment.order_number,
        shipmentDate: shipment.shipment_date,
        ageDays: Number(shipment.working_days) || 0,
        outstandingUnits: Number(shipment.outstanding_units) || 0,
      })),
      policy: REPLENISHMENT_POLICY,
    });
  } catch (error) {
    console.error("Victron replenishment report error:", error);
    return NextResponse.json(
      { error: "Unable to load the replenishment report." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  const user = await currentUser();
  if (!user || user.role !== "admin")
    return NextResponse.json(
      { error: "Admin access required" },
      { status: 403 },
    );
  await ensureAuthSchema();
  const body = await request.json();
  const sku = String(body?.sku || "")
    .trim()
    .toUpperCase();
  if (!/^[A-Z0-9-]{3,}$/.test(sku))
    return NextResponse.json(
      { error: "Provide a valid SKU." },
      { status: 400 },
    );
  if (typeof body?.note === "string") {
    const note = body.note.trim();
    if (note.length > 2000)
      return NextResponse.json(
        { error: "A note can be at most 2,000 characters." },
        { status: 400 },
      );
    if (note)
      await pool.query(
        `
      INSERT INTO victron_replenishment_notes (sku, note) VALUES ($1, $2)
      ON CONFLICT (sku) DO UPDATE SET note = EXCLUDED.note, updated_at = NOW()
    `,
        [sku, note],
      );
    else
      await pool.query(
        "DELETE FROM victron_replenishment_notes WHERE sku = $1",
        [sku],
      );
    return NextResponse.json({ ok: true, note: note || null });
  }
  return NextResponse.json({ error: "Provide a note." }, { status: 400 });
}
