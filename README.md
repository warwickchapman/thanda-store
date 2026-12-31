# Thanda Store

Dealer inventory portal for Thanda Store. The repository contains a Next.js B2B storefront, PostgreSQL-backed catalogue, supplier/Xero synchronization jobs, and a small internal user administration area.

The public marketing integration exposes up to eight public-eligible products from the existing sales-based Popular ranking and a guest quote-enquiry form without opening the full trade catalogue or its prices. See [Public product selection and website enquiries](docs/public-storefront.md) for the API contract, sales workflow, abuse controls, mail budget and rollout.

The root README is the operational source of truth. [`thanda-store/README.md`](thanda-store/README.md) is intentionally brief and points here.

For a developer-focused Xero implementation handoff, see [Xero Integration Handoff](docs/XERO_INTEGRATION_HANDOFF.md).

## Repository layout

- `thanda-store/` - Next.js application for the dealer portal.
- `thanda-store/scripts/sync-renogy-products.mjs` - warehouse-driven Renogy sync job.
- `thanda-store/scripts/sync-victron-products.mjs` - Victron E-Order catalogue, supplier stock, price and bounded missing-media sync.
- `thanda-store/scripts/sync-xero-stock.mjs` - Xero local/KZN stock sync for Victron and selected Thanda-owned products.
- `thanda-store/scripts/sync-xero-contact-access.mjs` - Reconciles enabled Xero primary/additional people and archives portal access removed in Xero.
- `thanda-store/scripts/sync-xero-sales-history.mjs` - Caches net Xero customer sales by SKU: eligible sales invoices less eligible customer credit notes.
- `thanda-store/scripts/process-xero-webhook-events.mjs` - Processes verified Xero Invoice, Credit Note, and Contact webhook events from the durable local queue.
- `thanda-store/scripts/generate-product-thumbnails.mjs` - batch thumbnail generator for supplier product images.
- `thanda-store/scripts/extract-victron-allowlist.mjs` - standalone quarterly PDF SKU extractor for verification only; its output never selects operational products.
- `thanda-store/scripts/seed-product-overrides.mjs` - manual product metadata and placeholder seed script for hidden categories, voltage notes, and non-API product lines.
- `thanda-store/data/victron-zar-2026-q3-skus.json` - retained Q3 2026 PDF reference data for verification, not an operational allow-list.
- `db/products.sql` - PostgreSQL table setup for product data.
- `sync_db.js` - legacy CSV import helper.
- `sync_renogy_inventory.py` - experimental Renogy enrichment script.
- `renogy_*` scripts - supplier-specific authentication/API experiments.

## Architecture

- **Storefront:** Next.js application in `thanda-store/`, served by PM2 behind Nginx at `https://store.thanda.solar`.
- **Catalogue:** PostgreSQL `products` records keyed by `(supplier, sku)`. Product details that do not belong in first-class columns are stored in the JSONB `details` field.
- **Supplier stock and pricing:** Renogy and Victron scripts refresh supplier information. The store never derives a buyer price from a supplier/distributor cost.
- **Local KZN stock:** Xero Items refresh `details.localStockOnHand` for Victron products and the LoRa placeholder.
- **Victron inbound stock:** The hourly E-Order job reads the Shipments and Backorders APIs and stores a local, transient planning snapshot. Billed invoice quantities create or extend expected inbound orders; E-Order status never confirms receipt. Administrators physically count deliveries and use **Confirm all** or **Confirm partial**. Receipt requests the existing debounced Xero Items reconciliation but never writes KZN stock directly. Shipment references containing `RMA` are excluded.
- **Victron replenishment:** `/admin/replenishment` uses only local PostgreSQL data: cached Xero sales over 30 and 90 days, Xero-sourced KZN stock, unreceived inbound quantities, current Victron backorders, configured minimum stock levels, and an optional provisional E-Order cart. It groups replacement SKU families and recommends the current SKU using the higher daily demand rate, a 5-day supplier lead time, 2 days of safety stock, and a 14-day target cover. Backorder quantities already represented by an open inbound balance on the same order and SKU family are not counted twice. The cart remains a replaceable HTML upload because E-Order exposes no cart API. A 120V-only cart SKU gets a US flag, voltage label and pink row. The warning uses saved evidence for the ordered SKU or its equivalent retail packaging, and shows the actual ordered SKU when the table displays a replacement family. Unmatched 120V cart lines appear under the E-Order cart summary. This adds zero provider calls.
- **Victron stock minima:** `/admin/victron-stock-minima` is the ongoing maintenance screen for minimum KZN stock by current Victron SKU. The initial positive levels were seeded once from the Victron stock-sheet workbook; values are thereafter maintained here, rather than by recurring spreadsheet import.
- [Thanda Accounts](docs/thanda-accounts.md) provides one sign-in for Store and Live. Buyers still require an active Store account and linked Xero company.
- **Customer accounts:** `/accounts` serves company-scoped quotes, invoices and credit notes from a local Xero document snapshot. It never exposes Xero public links or documents belonging to another Xero contact. PDFs are fetched only after the current portal user's linked Contact ID has been checked.
- **Images:** Original supplier image URLs remain in PostgreSQL. The first catalogue response that finds a missing thumbnail starts background WebP generation; the current response falls back to the supplier original.

Generated local data files such as CSV exports, Excel reports, `node_modules`, and Next.js build output are intentionally ignored.

## External API discipline

Supplier, accounting, and messaging APIs are finite operational resources. The portal must serve normal user requests from PostgreSQL-derived data, never by calling a supplier or Xero during page rendering. Scheduled syncs must use provider batching, pagination, conditional/modified-since reads, and webhooks where appropriate. Where Xero supplies a webhook, it replaces routine polling; polling remains only a low-frequency reconciliation safety net.

Before changing an integration, document the expected calls per run and per day, the provider allowance, and the safety margin left for existing jobs and interactive administration. Respect `429` and `Retry-After`; persist rate-limit headers when available and pause locally through a daily-limit reset instead of repeatedly making rejected calls. Initial backfills must be resumable and bounded, not an unbounded one-request-per-record loop.

### Xero usage in Admin

**Admin > Settings** shows daily use, calls remaining, the time of the Xero response in South African time and any recorded retry deadline. The meter uses the latest `X-DayLimit-Remaining` header in the Hub’s PostgreSQL ledger. Thanda uses the [Starter allowance](https://developer.xero.com/documentation/best-practices/api-call-efficiencies/rate-limits) of 1,000 calls per tenant per day and 60 per minute. Update `DAILY_LIMIT` in `src/lib/xero/allowance.mjs` if the plan changes. Counts by source include OAuth and other requests that can differ from the provider’s quota calculation.

| Daily allowance used | Calls remaining | What administrators see |
| --- | ---: | --- |
| Below 75% | 251 to 1,000 | The Settings meter only |
| 75% to below 90% | 101 to 250 | An amber warning and a link to Settings |
| 90% to below 100% | 1 to 100 | A red critical warning |
| 100% | 0 | A red daily limit reached message |

The warning appears across the Store for signed-in administrators. Settings shows the same severity on the meter. Buyers and staff using **View as** cannot see it. The meter distinguishes unavailable data from an exhausted allowance. Readings from a prior UTC day, observations over two hours old or snapshots last checked over 15 minutes ago are out of date. A new reading below the threshold clears the warning. The display never assumes the provider has reset its allowance.

**API budget.** The existing five-minute `thanda-store-xero-allowance-monitor.timer` reads the stored Hub status once per run and also publishes a minimal `runtime/xero-allowance.json` snapshot beside `CODEX_ALERTS.md`. The existing Admin alert check reads that file on navigation, focus and its one-minute interval. The banner can therefore lag a Hub observation by about six minutes. **Refresh status** in Settings reads the Hub ledger directly. The indicator adds zero Xero, supplier or Hub requests per run or day, including on a cold start. There are no additional polls, retries, credentials or backfills. Both the worker and the Store must share the runtime directory. A missing snapshot leaves the other Admin alerts and manual status check available.

These indicators do not change the 300 and 150 remaining-call operational alerts, the Hub’s 150-call reserve or the quote PDF worker’s minimum of 302 remaining calls before a cold download. The invoice webhook worker retains its cap of 20 individual invoice requests per run and spends no Xero calls when idle. Before production Xero work, read `/root/thanda-store/runtime/CODEX_ALERTS.md`. A `WARNING` or `CRITICAL` status blocks non-essential Xero work until investigated.

Validate locally from `thanda-store/` with `node --test test/xero-usage.test.mjs test/xero-allowance-monitor.test.mjs`. The tests cover the exact boundaries, missing and stale readings, permissions, the source of the readings and the unchanged operational alerts.

Customer Accounts reads its protected, per-contact PostgreSQL snapshot immediately. A first view, a snapshot older than six hours, or an eligible manual **Refresh** queues a background import instead of making the browser wait. The existing five-minute Xero webhook worker imports one company's complete stored Hub Quotes, Invoices and CreditNotes snapshots per run. Each collection is pinned to its Hub content revision; unchanged scans may advance observation times without changing that revision, so the import retains the earliest observation for the whole collection. Records are published in batches in one transaction only after all three collections validate. Failed or incomplete imports retain the previous history and remain queued with a five-minute retry cooldown. Source observation and successful local import times are recorded separately. New portal quotes and other locally confirmed changes survive an older Hub snapshot. Manual refreshes are limited to once per 30 minutes after a successful import; repeated requests coalesce.

Accounts budget: listings, searches, pagination and statements make **zero Xero or supplier calls**. The background import also makes zero provider calls: it reads only stored Hub collections. Its internal Hub cost is `floor(quote_count / 100) + floor(invoice_count / 100) + floor(credit_note_count / 100) + 3` requests per company import, including each collection's terminating page. The worker runs at most 288 times daily, with one company per run; imports are capped at 1,000 pages per collection, five minutes overall and 20 seconds per response. There are no in-run retries. Hub polling/webhooks and their existing Xero reserve are unchanged. Explicit PDF retrieval and quote acceptance retain their existing individual Hub command paths. Account listing views, PDFs, statements and acceptance actions are audited in `portal_activity_log`.

Every Xero integration change must be checked against the official [Xero OpenAPI 3 specification repository](https://github.com/XeroAPI/Xero-OpenAPI) before implementation. OAuth scope selection and validation must use only Xero's official [OAuth 2.0 scopes reference](https://developer.xero.com/documentation/guides/oauth2/scopes/); never infer a scope from historic tokens, OAuth errors, SDK constants, OpenAPI annotations, or examples. Follow Xero's [API Call Efficiencies guidance](https://developer.xero.com/documentation/getting-started-guide/) as a mandatory design rule: prefer webhooks where Xero supports them, cache derived portal data, use supported filters and `If-Modified-Since`, paginate deliberately, and retain a low-frequency reconciliation path. Do not invent request parameters or assume batch support. Every new or changed API feature requires a documented budget: request paths, cold-cache/backfill cost, scheduled daily cost, retry behaviour, cache invalidation source, reserve impact, and stop threshold. Unbounded customer-triggered API work must be redesigned before deployment. The local Xero usage ledger records response allowance headers by source and Admin Settings displays the daily breakdown without consuming Xero allowance.

## Local development

```bash
cd thanda-store
npm install
npm run dev
```

The app reads products from `GET /api/products`, which queries PostgreSQL through `src/lib/db.ts`.

## Command reference

Run commands from `thanda-store/`. Scheduled commands should not normally be run by hand; the intended use is noted below.

| Command | Purpose | When to run it |
| --- | --- | --- |
| `npm run sync:renogy` | Refresh Renogy catalogue, supplier stock, price and image metadata. | The VPS runs it every five minutes. |
| `npm run sync:victron` | Refresh existing Victron products, discover eligible tracked Thanda items and repair up to five missing media records. | Full paginated E-Order read every four hours; persistent schedule and cooldown gates also apply to CLI runs. |
| `npm run sync:victron-orders` | Refresh E-Order shipment invoices and the transient backorder snapshot. | Independent hourly timer; Admin manual attempts have a five-minute interval. |
| `npm run sync:victron:scheduled` | Legacy sequential wrapper. | Not used by production timers; use the independent services. |
| `npm run sync:victron:extended` | Process up to five due Victron image/document records through the extended endpoint. | Intentional bounded maintenance only; `-- --media-sku <SKU>` prioritises one code without bypassing cooldowns, due dates or request caps. |
| `npm run sync:all` | Run the Renogy and lightweight Victron syncs in sequence. | Manual recovery only. Production uses separate timers to protect Victron's API allowance. |
| `npm run sync:xero-stock` | Refresh local/KZN stock from Xero Items. | Manual stock correction check only; the VPS runs it every 30 minutes. |
| `npm run sync:xero-accepted-quotes` | Replace the cached snapshot of current accepted Xero quote reservations. | Manual recovery only; production runs it after the 30-minute stock sync. |
| `npm run sync:xero-planning` | Refresh Xero stock and accepted quote reservations sequentially. | Production 30-minute planning timer. |
| `npm run sync:xero-stock -- --if-requested` | Refresh local/KZN stock only when an Invoice webhook requested it. | VPS runs it every five minutes; it makes no Xero request when no request is pending. |
| `npm run sync:xero-contact-access` | Full reconciliation of enabled Xero-backed users removed from their linked Xero contact. | Daily safety net only; Contact webhooks normally handle changes. |
| `npm run sync:xero-sales-history` | Incrementally cache authorised/paid sales invoice SKU lines for Home favourites. | Daily safety net only; Invoice webhooks normally handle changes. |
| `npm run sync:xero-webhooks` | Process queued Xero Invoice/Contact webhook events. | VPS runs it every five minutes. It exits without a Xero call when the queue is empty. |
| `npm run images:thumbnails` | Generate missing WebP product thumbnails. | Exception/recovery use only. Normal thumbnail generation is automatic. |
| `npm run seed:product-overrides` | Apply display metadata and create the LoRa/Hubble placeholder products. | After a database rebuild or when intentionally reapplying product display rules. |
| `npm run seed:enertec -- --dry-run` | Validate the three restricted Enertec ranges and show counts without a database connection. | Before reviewing or applying the Enertec preview. |
| `npm run seed:enertec -- --write` | Import/update the restricted Enertec preview from the reviewed October source file. | Only after the catalogue access protections are deployed. Never scheduled automatically. |
| `npm run extract:victron-allowlist -- <pdf> <output>` | Extract reference SKUs from a quarterly Victron ZAR PDF. | Optional quarterly verification only. The legacy command name does not make the output an operational allow-list. |
| `npm run start` | Start the production Next.js server. | PM2 owns this in production; use `npm run dev` locally instead. |
| `npm run lint` | Run ESLint. | Before committing frontend or API changes. |
| `npm run build` | Produce a production build. | Before deployment; the VPS build is the authoritative check. |

Required environment variables:

```bash
DATABASE_URL=postgres://user:password@localhost:5432/thanda_store
RENOGY_TOKEN_CACHE_FILE=/var/lib/thanda-store/renogy-token.json
RENOGY_PRODUCT_SOURCE=export
VICTRON_EORDER_API_KEY=...
VICTRON_THANDA_DISCOUNT_FACTOR=0.525
XERO_CLIENT_ID=...
XERO_CLIENT_SECRET=...
XERO_REDIRECT_URI=https://store.thanda.solar/api/xero/callback
XERO_TOKEN_FILE=/var/lib/thanda-store/xero-token.json
XERO_CONNECT_SECRET=...
XERO_WEBHOOK_KEY=... # Xero Developer app webhook key; required by the PM2 Next.js process
DEFAULT_B2B_DISCOUNT_PERCENT=30
WAREHOUSE_CSV=/absolute/path/to/warehouse_inventory.csv
RESEND_API_KEY=re_...
OTP_FROM_EMAIL='Thanda Store <sales@thanda.solar>'
PORTAL_BASE_URL=https://store.thanda.solar
PRODUCT_THUMBNAIL_SIZE=600
PRODUCT_THUMBNAIL_IMAGE_BOX_SIZE=520
PRODUCT_THUMBNAIL_QUALITY=80
```

`DATABASE_URL` is preferred. `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DATABASE`, `POSTGRES_USER`, and `POSTGRES_PASSWORD` are also supported.
`RENOGY_PRODUCT_SOURCE` defaults to `export`; set it to `csv` only when deliberately testing with a local warehouse CSV.
Renogy supplier stock uses the product detail's **`availble`** field (the
provider's spelling), matching the partner portal's displayed **Inventory** and
quantity check. If that quantity is missing or invalid, use the export's
**Available** column and the export-download observation time. A real zero wins
over a positive fallback. Raw `inventory`, safety inventory, overseas totals and
`safety_remaining` are different fields; none is a substitute for available
stock. In particular, `safety_remaining` is used by Renogy's separate backorder
path. Quantities keep `details.supplierStockSource` provenance, and missing
quantities remain unknown. Reading a local CSV cannot create a fresh supplier
observation. This was verified against the partner portal's product-detail
rendering and live G2 response on 22 October 2026.

The [Renogy sync](#renogy-sync) section covers authentication, request counts
and recovery. Check stock handling with `node --test test/renogy-stock.test.mjs` and the guarded
`test/renogy-stock-sync.integration.mjs` against a disposable local database.

`VICTRON_EORDER_API_KEY` is required for Victron sync. The Victron API documentation recommends sending the key directly in the `Authorization` header; do not store it in source control.
`VICTRON_THANDA_DISCOUNT_FACTOR` defaults to `0.525`, meaning the Victron E-Order account price is Thanda's price after a 47.5% distributor discount from retail.
`XERO_CLIENT_ID` and `XERO_CLIENT_SECRET` are OAuth app credentials from Xero. `XERO_CONNECT_SECRET` protects the one-off `/api/xero/connect` URL because API routes are not behind the storefront Basic Auth middleware. `XERO_WEBHOOK_KEY` is distinct from OAuth credentials and must be configured in the PM2 environment that serves Next.js, not only in the systemd worker environment.
`DEFAULT_B2B_DISCOUNT_PERCENT` is the fallback discount when a user has no supplier-specific discount. The API clamps it to a maximum of 40% off list price.
`RESEND_API_KEY` enables Store email delivery through Resend. `OTP_FROM_EMAIL` defaults to `Thanda Store <sales@thanda.solar>`.
`PORTAL_BASE_URL` is the public portal URL used in account setup and password-reset emails. It defaults to `https://store.thanda.solar`.
`PRODUCT_THUMBNAIL_SIZE`, `PRODUCT_THUMBNAIL_IMAGE_BOX_SIZE`, and `PRODUCT_THUMBNAIL_QUALITY` control generated WebP framing. The defaults are appropriate for the current product cards; change them only when redesigning the image treatment.

## Catalogue categories and filters

The catalogue opens on **All**. Use the brand picker on a phone or the supplier tabs on desktop. **All** browses and searches every visible brand. Choosing Victron, Renogy or another supplier restricts results to that brand until you change the selection. The brand choices show their search-match counts and stay available even when a search has no matches. **Home** contains My favourites and Popular. Opening it clears the search, and searching from Home shows all-brand results. These controls filter the already loaded catalogue and add zero Hub, Xero or supplier calls.

Search matches are ordered by Thanda-wide net units sold over the same rolling 12 months as **Popular**, highest first. Equal totals and products with no positive net sales use product-name A–Z order, with natural number ordering. Credit notes reduce totals; confirmed Victron/Renogy replacements share family demand, and only Victron retail `R` codes are packaging aliases. The existing favourites response adds a complete ordered list of matching catalogue IDs, not sales counts or customer history, so products outside the Home top 20 are ranked too. Brand/category/availability filters preserve that ordering. Browsing without a search and Home rankings are unchanged. If popularity cannot be loaded, search remains usable in name order without treating missing history as a confirmed zero. This reuses the existing local sales query and adds no HTTP requests, database queries, provider calls, timers or retries.

The desktop catalogue has a left category sidebar with counts. On a phone, tap **Filters** to choose a category and refine the results. Tap the button showing the result count to return to the list. The selected category, result count, and removable filter chips stay above the products. **All categories** searches across the selected brand, or every brand in **All**. Changing category clears specification filters; changing brand clears all filters. Search clears the category and specification filters, retaining any selected availability. Counts beside categories are the search matches before specification/availability filters, so an empty filtered result never hides another category.

Category filters cover inverter/charger range, battery voltage, AC voltage and power; solar-charger battery voltage, charge current and maximum PV voltage; cable/adapter/connector type, family, cable length and conductor size; battery voltage and capacity; and solar-panel power and rigid/flexible construction. Only attributes present in the current category's data are offered. Multiple values in one filter mean **any of these**; different filters must **all** match. A multi-voltage product appears under each explicitly recorded compatible voltage. Unknown values remain unset and do not match a selected specification. Power keeps watts and VA distinct; no conversion is inferred.

**Thanda stock** reads cached `details.localStockOnHand`; **Supplier stock** reads `stock_on_hand` (or Hubble's existing manually maintained in-stock statement); **Unavailable** means the relevant sources confirm no stock; missing or untracked stock appears under **Stock unknown**. A product stocked in both locations matches both filters. LoRa uses local stock only. Confirmed unavailable products are hidden by default in catalogue/search results and Home favourites. **Show unavailable**, beside the displayed product count, includes them for the current page session; unknown stock remains visible. Selecting the sidebar's Unavailable filter enables this switch, and switching it off clears that filter. Category and availability facet counts retain the full matching assortment so hidden items remain discoverable; the heading count reflects displayed results. Existing cart eligibility rules remain in force. This display-only filtering adds zero Hub, Xero or supplier calls.

Supplier syncs persist `details.catalogueAttributes`, `details.catalogueAttributeSources`, `details.catalogueClassification` and `details.catalogueMeasurements`. Cached `technicalData` with exact supported specification labels and unit-bearing values takes precedence over conservative product-name parsing. Both a label-to-value object and entries with `name`/`label` and `value` are supported; unfamiliar supplier formats remain unparsed. Lightweight syncs retain previously cached extended specifications. Renogy's currently stored product names provide the battery/panel fallbacks; the sync does not fetch extra product specifications. Attribute values are exposed as `catalogue_attributes` in the existing protected catalogue response; raw source metadata stays server-side.

Customer-facing classification uses stored supplier subcategories and conservative product-name rules. It separates **Solar panels**, **Cables & connectors** and **Other accessories** without rewriting `products.category` or `details.subcategory`. The protected catalogue response includes the original `supplier_category` separately from its display `category`; Renogy eligibility still uses that original category. Specific mixed groups are checked for the sold item: a battery monitor stays a monitor, a mounting adapter is an accessory, and an antenna does not inherit the length of its included cable. Uncertain products keep their supplier grouping and receive no guessed specifications.

Cable length is stored as numeric metres in `details.catalogueMeasurements.cableLengthM`; conductor area is numeric square millimetres in `conductorSizeMm2`. Display/filter values use **Cable length** and **Conductor size**. `0,3m`, `0.3 m`, `30cm` and `300mm` all mean 0.3 m; `1,8 m` means 1.8 m. Ranges, fractions, multiple different lengths, unsupported units and ambiguous dimensions remain unset. Panel dimensions never become cable measurements. Cable families recognize VE.Direct, RJ12/RJ45, VE.Can–BMS types A/B, solar and shore-power connections. Manufacturer/supplier specifications override name parsing; reviewed exceptions override both.

A per-product `details.catalogueOverride` may contain `kind` (`cable`, `adapter`, `connector`, `panel`, `battery`, `inverter`, `charger`, `accessory`, `other`), `cableLengthM` and/or `conductorSizeMm2`. A non-empty `reason` recording the review evidence is mandatory. Measurements must be positive numbers, or `null` to explicitly suppress a measurement. For example: `{"kind":"cable","cableLengthM":0.3,"reason":"Checked packaging and manufacturer specification"}`. This is deliberately a small data correction mechanism, not a new admin editor. Update the reviewed product's JSONB key locally, then run the backfill; ordinary supplier syncs merge their fields while retaining the override. Removing an override and rerunning backfill restores supplier/name derivation.

Before changing classification rules, review a local metadata-only snapshot (`sku`, `supplier`, `name`, `category`, `details.subcategory`, `technicalData`, existing catalogue metadata, `catalogueOverride`, and `hidden`):

```bash
node scripts/review-catalogue-classification.mjs /path/to/snapshot.json /path/to/review.md
```

The report includes every category move, old/new cable measurements and unresolved classifications. Review movements as well as unchanged uncertain products before running a production write. The [2026-09-25 review](docs/catalogue-classification-review.md) records the current cleanup and retained uncertainties. Neither reporting nor backfill fetches supplier data.

Reviewed name patterns include explicit voltage/capacity/power/length units, MultiPlus/Quattro model battery voltage and VA ratings, and SmartSolar/BlueSolar MPPT PV-voltage/current pairs. MPPT battery compatibility is **never** inferred from the model pair: it requires explicit labelled compatibility or a supplier specification. Accessories and kits do not inherit the host product's ratings. Manufacturer references: [MultiPlus-II specifications](https://www.victronenergy.com/media/pg/MultiPlus-II_230V/en/technical-specifications-mp-ii-230v.html) and [SmartSolar model ratings](https://www.victronenergy.com/media/pg/Manual_SmartSolar_MPPT_100-30__100-50/en/introduction.html). The 450 V filter also covers SmartSolar MPPT RS 450/100 and 450/200, plus the solar-equipped Multi RS and Inverter RS 48/6000 models. Their manufacturer-rated maximum is recorded from [MPPT RS specifications](https://www.victronenergy.com/media/pg/SmartSolar_MPPT_RS/en/technical-specifications.html), [Multi RS Solar specifications](https://www.victronenergy.com/media/pg/Multi_RS_Solar/en/technical-specifications.html), and [Inverter RS Smart Solar specifications](https://www.victronenergy.com/media/pg/Inverter_RS_Smart_Solar/en/technical-specifications.html). The non-solar Inverter RS Smart and accessories do not receive a PV-input rating. Each saleable predecessor/current SKU keeps its own attributes; no succession map is duplicated. The filter records a catalogue rating, not a PV string-design limit; the manufacturer's installation constraints still apply. Parser changes need representative positive and ambiguous/negative fixtures in `test/catalogue-filters.test.mjs`.

Existing records use the same local derivation until stored attributes exist. To persist attributes without a supplier sync, run from `thanda-store/` with the normal database environment:

```bash
npm run backfill:catalogue-attributes             # dry run
npm run backfill:catalogue-attributes -- --write # persist local attributes
npm run test:catalogue-filters
```

The backfill scans 250 records per batch, is restartable, and changes only derived attribute, provenance, classification and measurement JSON. Concurrently changed records are skipped and can be picked up on the next run. It does not change stock, pricing or supplier observation timestamps. Catalogue discovery works on each existing saleable SKU row; it does not aggregate successor-family stock or copy predecessor specifications. The existing `victron_sku_successions` image fallback and fulfilment/planning family resolution remain authoritative in their respective workflows.

**API budget:** filtering, drawer/category changes and the backfill make **zero supplier or Xero calls per action/run/day**. Extraction reuses each scheduled sync's existing responses and one local PostgreSQL metadata read per upsert; provider endpoints, schedules, quotas, reserves, timeouts, retry/429 handling and stop thresholds are unchanged. Existing extended specifications are reused without triggering the extended endpoint. Attributes are replaced when the normal catalogue sync updates a product, or by the local backfill after a parser change. There is no external cold-cache fill, customer-triggered refresh, or new polling loop.

## Pricing rules

The Renogy sync stores Renogy's unit price as Thanda's distributor cost. That value must never be displayed as the buyer price.

`GET /api/products` calculates buyer-facing prices from the supplier list price:

- `recommended_retail_ex_vat` is the internal field name for the supplier list price normalized to excluding VAT. The storefront labels it **List Price Excl. VAT**.
  - Renogy product-detail `originalPrice` is the list price excluding VAT. The partner portal displays that value including VAT. The sync stores this explicitly as `recommendedRetailExVat` with `recommendedRetailPriceVatMode: ex_vat`; `unitPrice` remains Thanda's distributor cost and is never shown to buyers.
  - Victron South Africa list price is derived from the E-Order account price: `eorder_price / 0.525`. Quarterly PDFs are verification references only; they never control pricing, product selection or synchronization. The raw Victron API retail field is kept in product details for comparison only.
- `your_price_ex_vat` = the list price less the configured B2B discount.
- B2B discount is capped server-side at 40%, even if environment configuration or user data asks for more.

All customer-facing prices in the portal are displayed excluding VAT.

Supplier-specific discounts belong to the linked Xero contact in `contact_supplier_discounts`, so every user in a company sees the same prices. **Admin → Companies** owns company pricing; the individual user editor owns API access. Victron and Renogy discounts are capped at 40%. LoRa products do not receive a B2B discount; the Xero sales price is the buyer price.

**Admin → Victron catalogue review → Selling prices** separately compares each existing Xero item's selling price with the verified E-Order list price. A correct purchase cost does not hide a selling-price difference. Review the before/after amounts and approve a single update or up to 50 selling-price changes for one company; these actions update Xero's `SalesDetails.UnitPrice`, preserving its current sales account/tax settings and all purchase/stock fields. Ordinary catalogue syncs still make no Xero writes. The review uses E-Order's explicit list price where available; the storefront's cost-derived list can differ by a cent because of rounding.

The same review provides **Retired items with zero stock**, a manual Xero archive worklist. Only proven retired/removed literal SKUs with known zero tracked company stock are ready. Unknown, untracked, nonzero or stale balances remain held, with replacement details retained. Check open orders and complete archival in the selected Xero company before recording completion; this action does not delete or archive Xero items automatically. See [the catalogue review workflow](docs/victron-catalogue-review.md).

## Stock freshness and data health

The storefront shows product-level availability without a global source-health panel. Operational source status belongs in **Admin → Data health**. Source observation times are not page-load or local import times. Stock whose quantity or observation is missing remains **unknown**; confirmed zero remains zero. Xero missing/untracked items are unknown rather than zero. Hubble availability is explicitly manual, and LoRa has only Thanda stock. The **Stock unknown** filter keeps uncertain products discoverable without labelling them unavailable. Catalogue and favourites failures have their own Retry message and never masquerade as empty search results.

**Admin → Data health** (`/admin/data-health`) shows what needs action first: source imports that failed or are late, real stock-record problems, catalogue removals, and confirmed additions waiting for their stock import. A successful supplier update can remove a product without failing its stock feed. Each card explains the source, next action and responsible person; raw timestamps, affected codes and request history are collapsed. **Thanda stock in Xero** means Thanda's owned inventory. **Victron/Renogy supplier stock in ZA** means supplier availability. Sensible's inventory stays separate and is not added to Store stock. Failure messages are bounded categories, not provider response bodies.

The summary names actual work rather than counting supplier panels: for example,
**5 Victron products need archive checks** and **2 Renogy products need a supplier
decision**. Total supplier removals are background information under update
details, not extra tasks. Archive links open Thanda's **Archive candidates**;
company totals continue to count only cost changes, new products and active
review candidates. Each named pending Store product links to its exact archive
proposal; **Open all Thanda archive candidates** includes other Xero items too.
A separate archive button keeps pending cleanup visible when
those totals are zero. Inventory planning's Data health header has a **Review**
link to the full page. Renogy's **Draft enquiry** builds editable text from saved
article codes and canonical replacement records; copying/sending is deliberate
and no mail, supplier or Xero request is made by drafting it. Each unresolved
Renogy item has its own draft action and a supported link to the existing
replacement editor. Recorded relationships do not become undecided when stock
updates are late. A supplier reply can instead be recorded as temporary
unavailability (review again in 90 days) or confirmed discontinuation, with a
required note and undo. Replies never change stock, prices, visibility or Xero.
They apply only to the current continuous supplier absence, so a reappearance
followed by removal starts a new decision. Returning from a decision editor
refreshes saved Data health, with focus/visibility events coalesced over
15 seconds and no repeating poll.

**Stock records to check** distinguishes missing Xero items, untracked inventory, missing observations and overdue quantities, with a resolution for each cause. Correct Xero item/tracking problems with the bookkeeper; persistent feed or mapping problems go to the Store maintainer with the diagnostic report. Confirmed supplier removals link to catalogue management instead of asking staff to retry a successful import. Renogy export absence is recorded separately from a stock-detail failure; see [Renogy catalogue evidence](docs/renogy-catalogue-lifecycle.md). Cached rate-limit deadlines remain visible and cannot be bypassed.

Removal totals are informational. Only pending Thanda archive rows in the canonical saved comparison count as Victron archive actions; products never owned in Xero and completed archives do not create new tasks. Recorded completions immediately reduce that count using the same absence-episode rule as catalogue review. A failed, unavailable or overdue comparison shows an unknown work count and a compare-saved-records instruction, retaining completed decisions. Renogy absences prompt a supplier enquiry, separate from stock-data failures; existing canonical replacement records provide context without creating a second replacement map or changing stock.

**Check status** reads local evidence. A real administrator opening this page with Thanda stock evidence older than 35 minutes can queue the existing five-minute importer, provided no request is pending and no attempt occurred in the last 15 minutes. Confirmed Thanda catalogue additions and recorded archives queue that same importer immediately; repeated requests coalesce. The importer reads stored Hub data and retains the request until the Hub observation has caught up. It compares the captured request at completion so a newer catalogue action cannot be lost. Recent confirmed additions awaiting an older saved Items list show **Waiting for stock import** for at most two hours; a newer complete snapshot that still lacks the article remains a genuine stock-record problem. The page makes at most three local progress checks, 45 seconds apart. These checks never repeat a catalogue write or manufacture a zero balance.

API budget: Data health loads/progress checks and queue writes make **zero supplier/Xero calls**. The existing stock importer makes at most two internal cached Hub reads per queued run (`status` and stored `accounting/Items`), with existing timeouts and no in-run retries. The existing five-minute worker and 30-minute safety timer remain unchanged; together they bound stock-import invocations to 336/day before their existing shared lock suppresses overlap. Queuing coalesces local work, does not request a live provider refresh, and does not consume the protected Xero reserve. Failed imports retain the queue and last good evidence.

**Victron catalogue review** is the only Victron item worklist. Data health provides one link at the top of the page; it does not repeat Victron missing-item rows or their review counts. Excluded, silenced and ignored products remain in catalogue review. **LoRa item review** remains searchable with missing, pending and previously reviewed views, and is hidden when there are no LoRa records. Individual stock diagnostics are collapsed under **Technical details** and remain in the downloaded diagnostic report.

Data health and Replenishment share one Thanda inventory assessment per stock article. Current Xero definitions, previously tracked inventory, retained positive stock, sales/credit activity, open inbound balances, supplier backorders, a buying cart, accepted-quote reservations, stock minima and confirmed/unresolved creations require an inventory record. Hidden or purchasing-retired articles remain included when this evidence exists. Supplier ZA stock, voltage advice and **Ignore for 90 days** never determine Thanda's stock requirement. Only a complete, current saved Items list plus current stocking-source evidence can classify an absent article with no recorded requirement as **catalogue-only**. These articles are counted as information, without a stock-record warning; they are not assigned a physical stock quantity of zero. Missing, failed or overdue evidence keeps the assessment uncertain. The rules use retained local evidence, not an all-time physical-stock audit.

The existing stock job atomically saves sanitized complete Items evidence, retained tracking/known Victron identity, product quantities and successful import metadata in `thanda_inventory_evidence`. Failed or older imports cannot replace it. A recorded **completed Xero archive**, known zero at confirmation and a later complete absence observation can release dated historical requirements; it cannot release a current item, positive stock, an open commitment or unresolved creation. Catalogue retirement and ignores alone cannot do this.

A Victron name alone does not turn an untracked Xero service, such as extended warranty, into an inventory article. Tracked items outside the Store remain monitored, including after disappearance. Known stock articles and actual stocking commitments still require review if their Xero definition is untracked.

LoRa retains **Other actions**, **Check saved Xero list**, **Do not stock** and **Undo saved decision**. Its item check reads the Hub's complete stored `/Items` collection and imports only evidence at least as new as the Store's existing observation. Unknown remains unknown and tracked zero remains zero. Checks share the stock import lock and a global one-minute cooldown. Budget: one bounded stored-Hub read per explicit LoRa check, **zero provider requests**, and no new schedules or retries. The former Data health Victron creation and stock-review endpoints return an authenticated same-origin JSON `409 USE_CATALOGUE_REVIEW` with the catalogue link, before any product database lookup or Hub dispatch, so stale pages cannot bypass the current eligibility rules. Victron product commands use only the existing catalogue review's audited write path; see [daily catalogue review](docs/victron-catalogue-review.md).

| Source | Warn when the source observation is older than |
| --- | --- |
| Renogy supplier stock | 20 minutes |
| Victron supplier stock | 5 hours |
| Victron shipments/backorders | 3 hours |
| Thanda stock; accepted quote reservations | 2 hours |
| Sales and credit-note history | 36 hours |

These windows allow several scheduled runs; they are warning thresholds, not delivery or availability guarantees. Hubble manual availability has no automatic freshness promise. Sales history now retains the Hub's observation timestamps separately from import timestamps. Until its next normal successful sync, legacy history is reported as having unknown freshness. Status tables/columns are created by the normal jobs; status endpoints are read-only and treat absent evidence as unknown.

Replenishment keeps unknown quantities separate from zero across replacement families, including hidden predecessors and missing required articles. An inactive successor classified as catalogue-only no longer invalidates known stock under a predecessor. Historical predecessor sales still contribute to successor demand through `victron_sku_successions`; excluded catalogue-only codes are retained in the report DTO for audit. Base and `R` packaging aliases count once, including a usable retail observation when the base quantity is unknown. A missing required stock, sales, shipment/backorder or reservation observation withholds the suggested quantity and shows **Needs data**. A family with no inventory observations remains unknown rather than receiving an empty-sum zero. Open inbound/backorder-only families remain visible without inventing demand. Stale or failed sources with usable retained values keep both the calculation and the usual **Order / Top up / Partial / Satisfied / Covered** status. A separate warning icon opens a dialog with the reasons and links to Data health, without increasing table row height. Supplier freshness does not change the calculated target or order quantity. Overdue inbound and unmatched accepted-quote lines also require review. Unknown quantities sort last in either direction. No source is refreshed by opening the report.

Budget: data health, catalogue filtering and replenishment add **zero supplier, Hub or Xero calls per request**, including cold state and retries. Existing sync instrumentation adds zero provider calls per run/day, no backfill, no provider retries and no schedule change. Existing provider limits, cooldowns and reserves remain in force. Source timestamps and job outcomes change only on normal scheduled work; **Retry** retries a local read.

Inventory assessment budget: two additional local set-oriented SELECTs read the saved inventory row and stocking requirements; no per-article queries. Capturing complete inventory evidence reuses the stock job's existing Hub status and stored `GET /Items` reads (two internal reads per run, 96 per day on the 30-minute timer), with **zero additional Hub, supplier or Xero calls** and no changed Xero request parameters. Cold/failed state is unknown until normal imports succeed. No new polling, schedules, retries, backfills, OAuth scopes or write capabilities are added; the shared provider limits, reserve, cooldowns and usage ledger remain unchanged. Deployment can seed the new local row with one normal stored stock import; this does not request live Xero data.

Validation: `node --test test/*.test.mjs` covers pure contracts. The company and freshness integration suites use isolated synthetic PostgreSQL schemas and a local fake Hub; see the commands in `docs/customer-commerce.md`. No real customer, supplier or accounting data is needed.

## Portal users and OTP login

[Thanda Accounts](docs/thanda-accounts.md) checks the password and emailed code, then Store opens a local session for an eligible user. Configure `ACCOUNTS_CLIENT_SECRET` in the Store runtime. Keep client secrets outside Git.

Administrators can view User Admin at `/admin/users`. The page shows a compact Xero connection indicator; **Admin → Settings** contains the global connection details, cached allowance and reconnect control. Any portal administrator can reconnect Xero because the integration is global; only an administrator with **Manage users** permission can invite people, alter roles or permissions, edit account setup, or enable and disable accounts. This avoids granting customer/account-management powers to every administrator. A user manager can create an internal administrator without a Xero customer contact; those internal accounts are kept in the local **Thanda staff** organisation. Buyer invitations remain linked to a Xero customer contact.

Administrators with **Manage users** manage company records at `/admin/companies` and people at `/admin/users`. Both lists open with search available. Search by company or user email. You can also search Companies by Xero contact ID. The Admin menu groups people and sales, stock and planning, and system settings in that order. Select **Edit** for a personal account page ordered by company, email, permissions, customer API access and account actions. Access level and Manage users changes require **Save permissions** beneath those controls; the page marks unsaved changes. Xero connection diagnostics remain in Settings.

In User Admin, **Add user** expands the invitation form and **Add company** opens the company creation form in Companies. Its Xero tag shows the current connection check; open **Settings** for the full Xero allowance, reconnect action and quote creation control. The status check reads the Hub's stored state and makes no Xero API call. **API access** appears in the Store navigation for every signed-in user and under **Your account** in the Admin menu. The page shows the key controls and guide for enabled users, or explains that an administrator must enable access. The link in Edit user always opens the current administrator's own API access, not the edited person's keys.

#### Quote on behalf of a customer

1. With **Manage users** permission, tap **View as customer** in the Store to open User Admin. Search for a company or email. You can also start from the buyer’s details or an expanded company in **Companies**.
2. Tap **View as customer** beside the active buyer and check the email and company in the confirmation. This requires a linked Xero company. The Store opens with that buyer’s cart and pricing.
3. The pinned banner shows the buyer, company and acting administrator. The cart repeats the customer details above the quote reference. Check these details before tapping **Quote me!**
4. Close any open drawer and tap **Return to admin** to return to User Admin. This also works on the quote confirmation page. If the return fails, the banner stays visible so you can retry.

Customer view lasts up to one hour. Cart changes and quote requests use the buyer’s account, company discount and Xero Contact ID. Quote notifications and the local activity log identify the acting administrator. The buyer receives the normal quote notification, with wording that Thanda created the request on their behalf. Customer view cannot grant another administrator's privileges or create/revoke the buyer's API keys. Starting, stopping and viewing use stored portal data only, with zero supplier or Xero calls. A submitted quote uses the existing Hub quote request and normal notification path.

#### Onboard a buyer

1. Open **Companies**, expand **Add company**, enter a company name or primary contact email, and select **Search Xero**. Each explicit search asks the Hub for current Xero matches. Choose the correct company by name and Xero Contact ID, then select the primary and/or additional people who should receive Store access. Set the discounts and create the company. A company may be created without buyers; no person is activated unless selected. The selected people receive single-use seven-day setup invitations. If a selected email is missing from the current Xero contact or belongs to another Store user, creation stops without adding the company. The company name comes from Xero and its Contact ID stays fixed.
2. Search the compact **existing Store companies** list and click a company row to expand its pricing, portal users and Xero people controls. Links to a specific company open that row automatically. For a company already in the Store without a primary buyer, use **Invite primary contact** in the expanded row. For additional people, use **Add user** in User Admin or show the eligible Xero people in the expanded row and enable one. The email must belong to that contact's eligible primary/additional people. If sending fails after account creation, the page reports the failure and a user manager can resend from the user page.
3. The buyer chooses their password, opens Store and selects **Continue with Thanda Accounts**. Enter the email, password and the six-digit code, then select **Sign in**.

The admin never sets, stores or communicates the buyer password. For an active account without a pending setup link, User Admin exposes **Send password reset**. Buyers can also use **Forgot password?** on the sign-in page. It always returns the same confirmation regardless of account existence, and sends a new single-use seven-day setup link only for a login-eligible user. Reset emails are limited to one per account per minute. Disable an account to block future session checks without deleting its audit trail.

Changing a person's email validates it against the same company's eligible stored Xero people. It changes only that person, revokes their sessions, outstanding codes and API keys, and preserves the company link, discounts and colleagues' access. Invalid/duplicate email or unavailable Hub evidence leaves the account unchanged. Internal staff without a Xero contact remain individually editable.

Use **Move to another company** on the user page for an actual membership change. The destination must list that person's email as eligible; **Email at destination company** allows an email change in the same transaction. The transaction moves only that person, revokes their sessions/codes/keys, disables their API access and clears their personal cart; they use the destination company's pricing. Other members and company records are untouched. User managers must explicitly re-enable API access if appropriate. Company creation, price changes, email edits and membership moves are audited. Historical quotes stay associated with their original Xero contact. An organisation's Contact ID cannot be repointed through a user edit or a legacy relink request.

Xero remains the source of truth for company names and eligible people. The portal stores the Contact ID as identity and caches its name for display. The existing contact-access reconciliation updates names and archives portal access removed in Xero. Enabling a primary/additional person always requires an administrator; re-adding someone in Xero does not automatically restore access. Company pricing applies to every member; API access remains a separate per-person setting.

Contact-access reconciliation only changes a newly created company name or revokes a buyer after the Hub has observed that contact at or after the company or buyer was created. This prevents an older stored snapshot from undoing an administrator's live Xero check while the normal Hub contact stream catches up. Missing or invalid source observation times stop reconciliation without revoking access.

Company listing, pricing and membership bookkeeping read and write local PostgreSQL. The **Search Xero** button makes one bounded live Xero `GET /Contacts` request through the Hub per click; choosing a result, changing the selected people and opening the page make no provider requests. Company creation rechecks the chosen Contact ID and people with one live `GET /Contacts/{ContactID}` request before saving the company and selected buyer accounts together. Invitations then use one Resend submission per selected person; failed emails are reported with a path to resend. Existing company people and email/membership validation continue to use the Hub's stored contact evidence. There is no automatic Xero retry, polling, scheduled backfill or supplier call for this flow. The Hub caps combined admin lookups at 100 per tenant per UTC day, records the request source and returned allowance, enforces its daily reserve and `Retry-After`, and stops the action when it cannot validate current contact details. See [Shared Xero Hub](docs/xero-hub.md) for the live lookup budget and deployment capability.

Buyer invitations require a Xero contact link. Non-admin users cannot complete login until their organisation is linked to Xero.

For Store invitation and recovery mail, configure Resend in the Store environment. Accounts has a separate protected runtime configuration for login codes.

```bash
RESEND_API_KEY=re_...
OTP_FROM_EMAIL='Thanda Store <sales@thanda.solar>'
PORTAL_BASE_URL=https://store.thanda.solar
```

Keep the Resend key in environment only. Do not commit it.

## Product display rules

Category labels are normalized in the storefront:

- `And` displays as `&`.
- `Dc` displays as `DC`.
- `Smartshunt` displays as `SmartShunt`.
- `(ev)` displays as `(EV)`.

Products with `details.hidden = true` are not returned by `GET /api/products`. Victron `Solar Home System` products are marked hidden because that category should not be displayed in the dealer portal.

Products with `details.is120vAc = true` display an amber 120V AC warning. The current automated rule only marks Victron product names that explicitly contain `120V`; ambiguous voltage cases should be reviewed manually.

Stock display has two concepts:

- `localStockOnHand` in `details` is Thanda/KZN stock. This will eventually come from Xero.
- `stock_on_hand` is supplier stock from the supplier API.

Renogy products use two independently labelled fulfilment lines when both are available:

```text
Available now: n in stock (KZN)
Renogy Warehouse ZA: n in stock (4-7 working days)
```

Victron products use the equivalent wording with a 3-5 working day supplier lead time only when the E-Order South Africa warehouse quantity is positive:

```text
Available now: n in stock (KZN)
Victron Warehouse ZA: n in stock (3-5 working days)
```

When Victron ZA stock is zero, the portal displays `Victron Warehouse ZA: Out of stock / not available` and does not promise a lead time. The current E-Order product response exposes warehouse quantities but does not provide a reliable inbound-shipment ETA, so the portal must not infer one from the E-Order web interface.

Supplier-backed items with zero supplier stock and no KZN stock also show a diagonal red `Not available` card ribbon. The ribbon is suppressed when Thanda has KZN stock, because that item remains available immediately.

LoRa products are manufactured by Thanda, so they only display KZN stock. Hubble products currently use a manual availability string until an admin flip-control is added.

## Restricted Enertec preview

Enertec has three catalogue categories: **Energizer**, **Marine & Leisure** and
**CTEK**. Its products are available only to accounts configured privately in
`ENERTEC_PREVIEW_EMAILS` (comma-separated email addresses). The server checks the effective signed-in buyer's email
for catalogue/search, details, carts, favourites, quote creation/copying, CSV
downloads, API-key exports and media. Another administrator or another person
at the same company does not inherit access. Administrator **View as** uses
the target buyer's identity. Missing identity fails closed.

The private source is supplied through `ENERTEC_SOURCE_FILE`, falling back to
the ignored `thanda-store/data/enertec-products.json`: 155 unique supplier
SKUs from the three October 2026 PDFs. The import keeps 12 discontinued
Energizer products hidden and shows 143 active preview items: 35 Energizer,
51 Marine & Leisure and 57 CTEK. Three TBA items and the unresolved SMARTPASS
40-289/40-678 article show **price on request**. Neither missing prices nor
missing stock is advertised as a usable zero. Enertec availability reads
**Generally available in 1–2 days**. Quantities remain unconfirmed,
and normal availability checks keep cart controls disabled pending confirmation.

These are provisional fixed dealer prices compared directly with online buying
alternatives. No margin is reserved for the dealer's subsequent resale and
company discounts do not reduce the prepared prices again. Per-product margins
are inputs in the private source file alongside buying prices; neither belongs
in the public repository. Freight and battery-exchange terms still need review. `products.price` contains the dealer selling price; buying cost stays
in private metadata excluded from buyer catalogue/detail responses.

Deployment order matters: **deploy the access-protection code first**, then
configure the private account allowlist and source path, then run the dry-run
and explicit write command from the production application with its existing
database environment. An unset account allowlist hides the supplier from everyone
and prevents import writes. Importing the data into an older
running build could expose it. A seed run is transactional, updates Enertec
only, preserves existing stock observations and manual hiding, and never
changes Xero. Nothing is seeded by starting or building the application.

Reviewed photos and primary PDF resources are cached in PostgreSQL and served
through the existing protected image/document routes. Manuals keep their manual
label. Other verified resources may link to approved Enertec, CTEK and Forbatt
hosts. Restricted products are excluded from public thumbnail generation,
including manual/batch runs. Missing assets retain the normal placeholder.

The manual `scripts/mine-enertec-products.py` collection joins the displayed full
stock code to the private source SKUs. It saves its HTML, media, source hashes,
errors and progress in a private output directory; it never writes the catalogue.
Review identities, PDF contents and conflicting specifications before preparing
a version 1 enrichment manifest. Only verified fields and resources belong in
that file. Keep source evidence, buying prices, review exceptions and account
configuration outside the public repository.

Run `ENERTEC_ENRICHMENT_FILE=/private/bundle/approved.json npm run
import:enertec-enrichment` in the application for validation. Add `-- --write`
for a transactional import into existing Enertec records after the protected
media code is deployed. The importer reads local files only, normalizes photos,
validates PDF contents and checks source hashes. It preserves prices, costs,
stock, visibility and product identity. Later price imports retain enrichment.

API budget: normal catalogue reads, media reads, source imports and enrichment
imports make **zero supplier or Xero API calls**, cold or warm. The manually
started website collection is capped at **900 HTTP requests cumulatively across
resumes**, including redirects, robots checks and retries. The initial index has
about 440 pages; documents and primary photos are fetched only for exact source
SKU matches and reused by URL/content hash. One worker starts at most one request
per second per host, with a 20-second timeout and one retry for transient errors.
It honors robots restrictions, stops on 429 with persisted Retry-After, and does
not retry access-denied responses. HTML, PDF and image downloads are capped at
5 MB, 15 MB and 10 MB; imported files must also satisfy the existing 8 MB limit.
There are **zero scheduled requests per day**, no customer-triggered collection,
and no added polling or OAuth changes. Users may explicitly open additional
verified public document links. No provider allowance probe is made.

Validation: `node --test test/catalogue-access.test.mjs
test/enertec-catalogue.test.mjs` exercises real server routes with synthetic
authentication/database boundaries, identity-specific exports and guessed-ID
denials, plus synthetic source validation, fixed pricing, unknown stock and atomic
seed failure handling. `test/enertec-enrichment.test.mjs` checks content-only
updates, protected cached media, PDF validation and rollback. Run
`python3 -B test/enertec-miner.test.py` for bounded collection and resume checks.
No production database is needed for those checks.

## Product image thumbnails

### Add a store product from Xero

Open **Admin menu → Products → Add from Xero**, search by item code, name or
description, then select an item. Search uses the saved Thanda Xero listing and
shows its source observation time. Only items marked for sale in Xero are
offered. Already imported item codes (including hidden products and Victron
retail aliases) are identified so they cannot be added again. Explicit Victron
Replaces / Replaced by relationships come from `victron_sku_successions`; each
distinct saleable code retains its own stock and price, without family totals.

Tidy the store name and description, choose a category, upload a JPG/PNG/WebP
photo, and confirm the **selling price in ZAR excluding VAT**. This is a fixed
customer selling price; company discounts do not reduce it further. Xero's
saved price is a suggestion that the administrator must review. **Add to store**
publishes the item unless **Visible in the store** is unchecked. Reopen it under
**Added from Xero** to edit it or hide it. These products appear under **Thanda**;
existing supplier-managed products continue to use their normal import paths.

Edits never update Xero. The original Xero item ID and code remain linked;
the existing 30-minute stock projection refreshes inventory only and preserves
the store name, description, photo and price. Untracked, missing or renamed
Xero items show stock unknown rather than zero. A reused item code cannot
silently attach the product to a different Xero item.

Photos are decoded with a 25-megapixel limit, resized to at most 1200×1200 and
converted to WebP with metadata stripped. Uploads are limited to 8 MB. They are
stored transactionally in PostgreSQL `store_product_images` alongside the
product edit, served through `/api/store-product-images/[id]`, and included in
normal database backups. No filesystem upload directory or deployment copy is
needed. The image table is created on first save. Product details retain the
last editing administrator and edit time.

The same editor accepts **one optional PDF datasheet per product**. Upload it
beside the photograph; when editing, the current filename opens the saved PDF.
Choosing another PDF replaces it when you save. **Remove datasheet** marks it
for removal, with **Undo removal** available before saving. Leaving the field
empty preserves the existing file. Customers see a **Datasheet** link under
**Product resources** in the product-details panel.

PDFs must be readable and password-free. Photo and PDF uploads together are
limited to **8 MB per save**, within the existing 9 MB multipart request limit;
large photo and datasheet uploads can be saved in two steps. The PDF bytes and
filename are stored transactionally in PostgreSQL `store_product_datasheets`,
with a revision recorded in product details. They survive stock syncs and are
included in database backups. `/api/store-product-datasheets/[id]` requires a
signed-in user; hidden products are accessible only to administrators. Replaced
or removed files stop resolving at their old revision URLs. File reads and
datasheet edits make zero external API calls.

The Store's Nginx HTTPS server block must set `client_max_body_size 9m;` to
allow an 8 MB photograph plus multipart form fields. Keep the application's
8 MB combined upload and 9 MB request limits in place. Back up the proxy configuration,
run `nginx -t`, and reload Nginx after changing this setting.

API budget review: search and new-product validation each read one complete
stored `/Items` collection from the tenant-scoped Hub; they never refresh it or
call Xero. Page loads, edits, photos and customer reads use PostgreSQL only.
Cold-cache/backfill cost, added calls per run/day and reserve impact are all
**zero provider calls**. There are no retries or polling. Incomplete/unavailable
Hub evidence stops search/import with a retryable error; it is not shown as an
empty list. Existing Hub synchronisation supplies invalidation and allowance
monitoring. No Xero operation, scope, schedule or provider limit changes.

Validation: `node --test test/store-products.test.mjs` covers input, duplicate
and succession handling, stored-source failure and stock identity semantics.
`RUN_STORE_PRODUCTS_DB_TESTS=1 node test/store-products.integration.mjs` uses a
disposable local schema and fake Hub to test imports, concurrent duplicates,
photos, datasheet replacement/removal, edits and subsequent stock sync without
contacting Xero. `node --test test/store-product-datasheet.test.mjs` checks PDF
validation and product-detail links.

The storefront should not render supplier originals directly when a local thumbnail exists. Supplier images can be very large, inconsistently framed, or temporarily unavailable.

The authenticated catalogue API lazily queues thumbnail generation when it first encounters a product with an `image_url` but no local WebP. That request still uses the supplier image immediately, so browsing never waits for image processing; a later request uses the local WebP. The worker is detached from the request and retries a missing thumbnail at most once every five minutes per app process.

This is self-maintaining for normal product imports. No thumbnail timer or post-sync batch action is required. A newly imported product receives a thumbnail after the first authenticated catalogue load that includes it.

The batch command remains useful after a large import or when regenerating a changed source image:

```bash
cd thanda-store
npm run images:thumbnails
```

The thumbnail job:

1. Reads products with `image_url` from PostgreSQL, or specific products selected with `--id`.
2. Downloads supplier originals only when the local thumbnail is missing, unless `--force` is passed.
3. Writes normalized WebP files to `public/product-images/<supplier>/<sku>.webp`, served by the cached `/api/product-images/<supplier>/<sku>` media route.
4. Uses a white square canvas with padding so product cards have stable, mobile-friendly framing.

Useful targeted runs:

```bash
npm run images:thumbnails -- --supplier victron
npm run images:thumbnails -- --sku PMP482505012 --force
npm run images:thumbnails -- --id 123 --force
npm run images:thumbnails -- --limit 25
```

Use `--force` only after deliberately changing a source image or thumbnail settings. It overwrites the existing local WebP.

`GET /api/products` exposes `thumbnail_url` only when the local file exists. The storefront renders `thumbnail_url` first, falls back to the supplier `image_url`, then falls back to the placeholder icon. Local files are served through the cached public media route `/api/product-images/<supplier>/<sku>`. This keeps browsing resilient even if thumbnail generation misses a product.

## Home favourites and cart

Home is the first catalogue tab. **My favourites** ranks current visible catalogue SKUs from the linked Xero contact's authorised/paid sales invoices in the last 12 months. Repeat order count dominates, with a small 90/180-day recency boost. **Popular** is a simple global ranking by total units sold, so bulk sales are allowed to influence it.

Victron description markers in the exact form `If 0, order <SKU>` create a local SKU-succession relationship from the complete E-Order catalogue. The old SKU remains its own card while it has stock. Successor discovery follows the same current E-Order, saved Thanda inventory and eligibility rules as other new products; no quarterly PDF controls the relationship or import. Invoice history for all family members is combined into one Home ranking, which selects the newest orderable SKU.

Renogy replacements use the same stock-aware fulfilment and Home-history rules,
with explicit administrator-confirmed links in `renogy_sku_successions`. In
**Admin → Products → Renogy SKU replacements**, choose the previous and current
SKU from the saved catalogue, then save the link. For the Core Mini battery,
record `RBT12100LFP-M-G1-SA → RBT12100LFP-M-G2-SA`. Generation numbers and similar
names never create links automatically. Links can be removed, conflicts and
cycles are rejected, and the saved evidence identifies the administrator.

A Renogy predecessor with observed positive supplier or Thanda stock keeps its
own card and can fulfil the replacement family. Otherwise it leaves catalogue
discovery once its explicit successor is present; its database row, original
stock observations, prices, resources and sales history remain intact. Unknown
stock is never converted to zero. The replacement shows its own availability,
so a confirmed zero remains **Out of stock**, visible with **Show unavailable**.
Searching a previous item code also finds its replacement. Product details show
**Replaces / Replaced by**, and catalogue exports include `successor_sku` for
either supplier. Saved carts retain their original lines and resolve stock and
current pricing at quote confirmation; copying an old quote can select the
current successor. Renogy article codes are literal: Victron's retail `R` alias
rule applies only to Victron. The Victron table remains its canonical source.

API budget: succession administration, discovery, Home ranking, cart resolution,
quote-copy preview and exports read PostgreSQL only: **0 additional Renogy or
Xero requests per action, run or day**. No new provider endpoint, retry, cache
invalidation or sync schedule is introduced; existing provider limits and
protected reserves are unchanged. Supplier syncs preserve these local links.
The existing quote-submission request and its budget remain unchanged. Run the
focused unit tests with `node --test test/*succession*.test.mjs
test/sku-fulfilment.test.mjs test/sku-quote-copy.test.mjs` from the app
directory; the guarded `test/renogy-sku-successions.integration.mjs` exercises
saved-data workflows in a disposable local PostgreSQL schema.

For fulfilment, the server resolves the confirmed family when a product is added to the cart and again immediately before creating its Xero quote. Observed Thanda/KZN stock takes priority over supplier-only stock: sell owned predecessor stock first, then another owned family article. Only when no family member has owned stock does the existing closest stocked predecessor / newest successor rule apply. For example, `BPP900450110` with 12 owned units fulfils the Cerbo GX MK2 family ahead of `BPP900451100` with zero owned units and retained supplier stock. The selected article keeps its own SKU, price and quote availability description; quantities and prices are never copied between articles. This uses the existing succession table and saved PostgreSQL observations, adding zero supplier, Hub or Xero calls per action or day. Where multiple cart lines resolve to the same SKU, they are consolidated into one Xero quote line. Existing submitted request payloads remain immutable, and later cart edits survive completion of an earlier request.

When a successor has no own supplier image or generated thumbnail, its card temporarily uses the predecessor's image or thumbnail. The fallback is evaluated on every catalogue read: as soon as the successor receives its own supplier image or local thumbnail, the predecessor image is no longer used. This avoids blank cards without retaining a copied image as permanent successor data.

Invoice history supplies only ranking. Cards always show the buyer's current price, stock and availability. Product codes no longer in the live catalogue simply do not appear. The cart stores SKU identity and quantity only; server-side APIs recalculate prices and supplier discounts when the cart is read, and apply Victron fulfilment SKU selection when an item is added and again immediately before Xero quote creation.

**Quote me!** creates an exclusive-VAT Xero quote against the linked contact. It sends the current list price with the appropriate line discount, including zero discount for LoRa. The Admin setting chooses whether the confirmed quote remains a draft or is marked SENT; Xero requires a second API call for SENT. The cart clears only after the requested status is confirmed. It is not an order: acceptance, invoicing, credits and fulfilment are deliberately separate future workflow work.

New-cart and copied-quote lines explicitly send `TaxType: OUTPUT3` (Thanda standard sales VAT, 15%) while prices remain VAT-exclusive. The Hub also supplies this code to older Store callers and retains it when marking a draft SENT. Before confirming a new quote, the Hub checks each line's VAT and the subtotal/tax/total with decimal cent rounding. An incorrect or missing VAT response retains the actual QuoteID for review and blocks blind retries; the Store keeps the request/cart rather than issuing a success receipt. Portal quotes are standard-rated ZAR sales; special tax treatments must be handled by sales in Xero. Existing quotes are not automatically modified. The operation was checked against the official Xero OpenAPI `Quotes` request and `LineItem.TaxType` schema on 21 October 2026.

VAT-fix API budget: **zero additional calls per checkout, run or day**, with no new reads, timers, backfill or retries. DRAFT remains one write and SENT two, under the existing Store daily caps and Hub 150-call reserve. Tax verification uses the write response only; an uncertain/tax-invalid outcome stops for operator review under its original idempotency key.

**Quote delivery.** For new `SENT` quotes the Store emails the buyer the priced Xero PDF and a sign-in link to that exact quote. This includes copied quotes and quotes created using **View as**. The confirmation page also links to the quote. For `DRAFT` quotes the buyer gets an acknowledgement and Sales sends the final quote. Sales receives a separate notification in both modes. **Admin > Quote requests** shows whether the customer email is a receipt or a quote PDF and reports delivery problems. Changing **Create drafts only** affects new requests. Existing emails and saved requests retain their original behaviour.

**Quote API budget.** Creation takes one Xero write for DRAFT or two for SENT. No page load or client poll calls Xero. The existing worker prepares up to one new buyer PDF per minute. A cached PDF costs zero Xero calls and a cold PDF costs two reads. Across all attempts the limit is 200 preparations per rolling 24 hours, subject to the shared allowance and cooldowns. See [delivery limits and recovery](docs/customer-commerce.md#priced-quote-delivery). New requests are limited to 200 across the Store and 50 per Xero contact in any rolling 24 hours (at most 400 quote writes with SENT); retries with the same request ID remain available. The Hub logs each response and its allowance headers, serialises outbound requests and honours provider cooldowns. It never blindly recreates a quote after an uncertain write; an operator reconciles the saved request and QuoteID. Check the shared daily allowance before changing this flow or increasing quote volume.

## Customer accounts

Authenticated buyers can open **Accounts** from the store header. The view provides current and historical company-scoped Xero quotes, invoices and credit notes, with authenticated PDF retrieval. It has no public document links. A CSV statement download includes invoices and credit notes only; it is generated from the same protected, cached snapshot. Accounts returns 25 documents at a time, newest first. The **Newer** and **Older** controls page the local snapshot, while progressive partial search matches document number or reference without making a Xero request.

**Current** shows outstanding invoices and current quotes, including customer-submitted drafts labelled **Quote requested**; internal staff drafts stay hidden. A direct `?quote=` URL displays an explicit **Showing this quote / Clear quote filter** control. Clearing it or choosing a tab reloads that tab without the quote restriction. A signed-out visitor opening a quote link returns to that specific quote after login and OTP verification. Access still requires the matching company. Accounts reports queued imports, the saved source observation, and failures plainly; a failed read clears the previous list rather than presenting it as the requested result. An account with no complete imported history shows an unknown invoice balance and cannot download a partial statement.

Only a Xero quote in `SENT` status can be accepted from the portal. An `ACCEPTED` quote can be marked unaccepted, which returns it to `SENT`; the portal never rewrites it to a draft. Both operations re-fetch the individual quote, verify it belongs to the logged-in company's Xero contact, then update the status. The confirmed response is cached immediately and the full history refresh is queued. Statements are generated from the protected local document snapshot, so the Accounts feature does not request an unused Xero Reports permission.

Regression checks: run `node --test test/customer-accounts.test.mjs test/customer-document-projection.test.mjs test/customer-commerce.test.mjs` from `thanda-store/`. The optional real PostgreSQL check, `RUN_ACCOUNTS_DB_TESTS=1 node --test test/customer-document-projection.integration.mjs`, uses `DATABASE_URL`, creates and removes an isolated test schema, and uses fake Hub responses with no provider requests.

The Quotes tab offers **Copy to new quote**. It opens a review screen populated from the original quote's SKU lines. A retired Victron SKU is replaced only when the succession table identifies a live successor; live source SKUs remain unchanged. Buyers can change quantities, remove lines, and progressively search the current catalogue to add products. Saving recalculates the buyer's current price and supplier discount, re-applies the stock-aware Victron fulfilment rule, and creates a new Xero quote using the configured draft/SENT setting. The original quote is never changed.

The generic **Credit available** card is intentionally hidden for now. Xero's public Accounting API exposes Contact sales payment terms but not a contact credit-limit field, so any future credit-limit and payment-period values must be maintained explicitly in the portal rather than inferred from Xero.

## Xero stock sync

Xero is the source of truth for Thanda/KZN stock, not supplier warehouse stock. Supplier warehouse quantities still come from Renogy and Victron.

Run a one-off Xero stock sync:

```bash
cd thanda-store
npm run sync:xero-stock
```

The sync:

1. Reads and refreshes the OAuth token in `XERO_TOKEN_FILE` when needed.
2. Fetches Xero Items.
3. Matches exact SKU codes against products where `supplier = 'victron'`, plus the Thanda LoRa placeholder `LORA-RS-00120`.
4. Writes Xero `QuantityOnHand` into `details.localStockOnHand`.
5. Treats missing or untracked Xero items as local stock `0`.

For supplier-backed products, the storefront hides the KZN line when `localStockOnHand` is zero and continues to show the supplier warehouse line. For example, a Victron product with 4 units in Xero and 648 units at Victron displays:

```text
Available now: 4 in stock (KZN)
Victron Warehouse ZA: 648 in stock (3-5 working days)
```

Do not run this every five minutes. Xero has daily request limits, and local stock does not need supplier-style refresh frequency. Use a 30-60 minute timer for local stock, with a future admin "Sync now" action if operators need an immediate refresh.

## Xero OAuth setup

Xero uses OAuth 2.0 rather than a static API key. Create a Xero Web App with this redirect URI:

```text
https://store.thanda.solar/api/xero/callback
```

Configure these environment variables on the VPS:

```bash
XERO_CLIENT_ID=...
XERO_CLIENT_SECRET=...
XERO_REDIRECT_URI=https://store.thanda.solar/api/xero/callback
XERO_TOKEN_FILE=/var/lib/thanda-store/xero-token.json
XERO_CONNECT_SECRET=<random admin-only secret>
```

Then visit:

```text
https://store.thanda.solar/api/xero/connect?secret=<XERO_CONNECT_SECRET>
```

Approve access to the correct Xero organisation. The callback stores the rotating refresh token and selected tenant in `XERO_TOKEN_FILE` with file mode `0600`.

Current scopes are `offline_access accounting.settings.read accounting.contacts.read accounting.invoices`. Item stock sync uses settings read access. Contact read access is for linking store organisations to Xero contacts and reconciling the primary contact plus Additional people. `accounting.invoices` permits the sales-history read cache, draft-quote creation, and authenticated quote, invoice, and credit-note PDF retrieval. Admin users can reconnect Xero from `/admin/settings`; the admin route avoids exposing `XERO_CONNECT_SECRET` in the browser.

After a deploy that changes scopes, sign in as an administrator and use **Reconnect Xero** in Settings. The connection status identifies any missing permission. Do not run sales-history sync, create quotes, or use document PDFs until `accounting.invoices` has been approved.

Settings shows the latest Xero API allowance observed by the Hub: remaining daily and minute calls, when it was observed, and any recorded `Retry-After` deadline. Opening that page does not make an extra Xero request. If the daily allowance is exhausted, the timer records the reset deadline and later runs exit without calling Xero until then.

## Database

The app expects a PostgreSQL database with a `products` table. Apply the setup SQL with:

```bash
psql "$DATABASE_URL" -f db/products.sql
```

The sync job also creates or extends the required table defensively before writing products. Products are keyed by `(supplier, sku)` so multiple supplier lines can safely share the catalogue.

## Renogy sync

### Automatic login and authentication alerts

Configure the Renogy partner email/password securely on the production server:

```bash
ssh -t -F /dev/null root@app-01.sensible.co.za 'python3 /root/thanda-store/deploy/configure-renogy-auth.py'
```

The helper prompts for both values with hidden input, saves them in the existing
root-owned `0600` `/etc/thanda-store-supplier.env`, keeps a protected backup, and
runs an authentication-only check through systemd. Passwords, including spaces,
are preserved exactly. Do not paste credentials into chat, shell arguments or
Git. The normal five-minute timer picks up the new configuration automatically;
its next successful catalogue run supplies new stock observations. If another
sync owns the lock, verification exits with code 75; retry the check after it
finishes without re-entering credentials:

```bash
systemd-run --wait --pipe --collect --quiet \
  --property=EnvironmentFile=/etc/thanda-store-supplier.env \
  --property=WorkingDirectory=/root/thanda-store/thanda-store \
  /usr/bin/node scripts/sync-renogy-products.mjs --check-auth
```

Each job checks the protected `RENOGY_TOKEN_CACHE_FILE` first, falling back to
the initial environment token. It verifies the session with
`GET /api/sc/portal/account/info` and uses the returned `data.id` as the
contact ID for the export. HTTP 401/403 or portal codes 401, 403 and 3000108
trigger at most one password sign-in per run. A missing session can also start
that sign-in. A 404 indicates a route problem and leaves the cached session intact.

The Partner Portal returns a short-lived ticket for the password sign-in.
The worker uses it to look up the single account and request a session, then
verifies the contact ID before atomically replacing the `0600` token cache.
If the portal requires interactive verification or account selection, the
operator must complete that step in Renogy. The worker never guesses an
account or submits email verification codes. A failed renewal stops the run.
Scheduled jobs clear the login incident after completing the authenticated
catalogue work. An account check can succeed while the export still rejects
the session. An explicit `--check-auth` still clears the incident on successful
account verification. Check **Admin > Data health** after the next scheduled
run for the import outcome and stock timestamps.
Renogy HTTP/body `429` responses stop the job and persist `Retry-After` plus
returned rate-limit headers in `renogy_retry_state`. Scheduled jobs and auth-only
checks skip locally until that deadline; they never bypass a supplier cooldown.

An unresolved incident displays a persistent **Renogy login needs attention**
banner on every page for signed-in administrators, linking to Data health. It
refreshes local status on navigation, focus and every minute, and disappears
after verified recovery. Buyers and customer-view sessions cannot read these
alerts. Repeated failed jobs retain the same incident; the banner has no dismiss
control. It also warns when alert emails fail or exhaust their retry window.

The auth-alert worker sends at most one Renogy email per active admin address
per South African calendar day, even across separate incidents. A continuing
incident still gets just one email per address. If another incident opens
on the same day, its email waits until midnight in `Africa/Johannesburg`.
Recovery or loss of admin access cancels outstanding mail. The banner stays
visible throughout an unresolved incident, including while mail is waiting.
Email acceptance is distinguished from delivery; bounced/failed delivery is
reported locally. It reuses the protected Resend configuration and shared email
cooldown/worker lock already used by quote notifications. Install its timer after
deploying the committed application:

```bash
sudo install -m 0644 deploy/systemd/thanda-store-auth-alerts.service /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-auth-alerts.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now thanda-store-auth-alerts.timer
```

The service reads `/etc/thanda-store-supplier.env` and
`/etc/thanda-store-notifications.env`; the latter must contain the existing
`RESEND_API_KEY`. `OTP_FROM_EMAIL` and `PORTAL_BASE_URL` are optional, defaulting
to the Store sender and production URL. No email key goes into the supplier sync
environment. Incidents and the durable outbox live in PostgreSQL
`supplier_auth_incidents` and `supplier_auth_emails`. A recovered incident cancels
outstanding messages; a later auth failure opens a fresh incident.

Each healthy five-minute run uses `4 + 2N` requests plus image signing for
`N` warehouse SKUs. These cover the account check, export, file signing,
download, search and detail. For 105 SKUs that is 214 requests per run or
61,632 per day before image signing. A cold login uses three sign-in requests
and an account check. Replacing a rejected session adds four requests to a
normal run, plus one retry if rejection occurred during product processing.
That bounds additional requests at five per run or 1,440 per day at 288 runs.
Renogy's numeric allowance is unverified. The job retains its request timeouts,
single-run lock and persistent cooldown. Store browsing, admin status checks
and banners add zero supplier calls. The sync makes zero Xero calls.

The daily check reads PostgreSQL under the shared worker lock. It adds zero
Renogy, Xero or Resend calls, including on first use. The worker normally
makes one Resend POST and one delivery GET per newly alerted address, or
zero requests when idle or all mail is deferred. Each message is limited to
five send attempts inside 23 hours and three delivery checks. Each run stops
at eight requests or 40 seconds. Delivery checks may carry over into another
day. Before each POST the worker records the attempt against the address,
including retries that cross midnight. A timeout can hide an accepted email,
so only the same message may retry with its original idempotency key and
unchanged payload that day. Delivery checks never reserve a new day.
The worker paces at one request/sec,
retains allowance headers and honours shared `Retry-After`/quota cooldowns.
Resend's documented default is 10 requests/sec/team; account sending quotas are
plan-dependent. See [usage limits](https://resend.com/docs/api-reference/rate-limit)
and [24-hour idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys).
Repeated failures do not enqueue new mail; exhausted or permanent failures need
operator review, rather than an unbounded resend loop.

Validation: `RUN_SUPPLIER_AUTH_DB_TESTS=1 DATABASE_URL=<local-test-db> node
test/supplier-auth.integration.mjs` runs the real sync entry point against fake
Renogy and Resend services in a disposable schema. It covers credential handling,
renewal, cached tokens, export rejection, incident recovery, daily limits, delivery
failure, provider cooldown and retry expiry without live provider requests.

Run a one-off sync from the repository root:

```bash
cd thanda-store
npm run sync:renogy
```

The sync is intentionally warehouse-driven:

1. Request Renogy's all-products export with `POST /api/pp/report/item/export`.
2. Download the signed CSV from the object-storage URL returned by `common/file/preSignedUrl`.
3. Use the export as the master SKU and available-stock list.
4. Search `item/listPage` for each SKU across all categories with `ppItemCategory: []`, `discountId: null` and `productSearch: <SKU>`.
5. Use the returned Renogy wrapper `id` as the internal supplier item ID.
6. Fetch `item/{id}` for current price, name, category, and image metadata.
7. Update the existing Store records for the article. Where two saved spellings
   differ only in case and share the same Renogy item ID, both receive the same
   stock observation and pricing in one transaction. This preserves each
   record's existing Store ID, local stock and visibility. A new article gets
   one row using the normalised export code.

This is more reliable than scanning hand-picked category batches. Direct testing found that all 95 warehouse SKUs resolve through SKU search, while the old category scan only found 22 products.
The export itself contains SKU, description, available stock, in-transit quantity, and expected delivery date; it does not contain prices or image URLs.

### VPS supplier schedules

Renogy and Victron have different API characteristics and must not share one timer:

- `thanda-store-renogy-sync.timer` runs every five minutes.
- `thanda-store-victron-sync.timer` runs the catalogue every four hours (UTC 00/04/08/12/16/20). `thanda-store-victron-orders.timer` runs shipments/backorders independently every hour. Both use the PostgreSQL-backed Victron request controller; the old JSON cooldown is imported without shortening its deadline.

Both services load credentials from `/etc/thanda-store-supplier.env`, owned by `root:root` with mode `0600`. Never store supplier or database credentials in unit files, documentation, shell history, or source control.

`/etc/systemd/system/thanda-store-renogy-sync.service`:

```ini
[Unit]
Description=Sync Thanda Store Renogy catalogue and warehouse stock

[Service]
Type=oneshot
WorkingDirectory=/root/thanda-store/thanda-store
EnvironmentFile=/etc/thanda-store-supplier.env
ExecStart=/usr/bin/npm run sync:renogy
```

`/etc/systemd/system/thanda-store-renogy-sync.timer`:

```ini
[Unit]
Description=Run Thanda Store Renogy sync every five minutes

[Timer]
OnBootSec=1min
OnUnitActiveSec=5min
AccuracySec=30s
Unit=thanda-store-renogy-sync.service

[Install]
WantedBy=timers.target
```

Enable it with:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now thanda-store-renogy-sync.timer thanda-store-victron-sync.timer
systemctl list-timers 'thanda-store-*-sync.timer'
journalctl -u thanda-store-victron-sync.service -n 100 --no-pager
```

The Victron endpoint is a catalogue-wide paginated read, so a five-minute schedule repeatedly exhausts its allowance. Do not shorten the hourly timer without measuring page count and a sustained no-`429` run history.

### VPS Xero schedules and webhooks

Xero **Invoice CREATE/UPDATE** and **Contact CREATE/UPDATE** webhooks are the normal update path. `POST /api/xero/webhooks` HMAC-verifies the `x-xero-signature`, deduplicates events into `xero_webhook_events`, and immediately returns. The systemd webhook worker runs every five minutes, fetches only changed records, caps invoice work at 20 exact invoice-resource requests per run, and updates the derived invoice-history cache or linked-contact access. A processed customer-invoice event also writes a durable request for local stock refresh. The worker does no Xero work when its queue is empty.

Xero does not expose Quote webhooks, so accepted quote reservations use a bounded full snapshot. The 30-minute planning service fetches `Status=ACCEPTED` Quotes in pages of 100 immediately after the stock sync; with the current single page this is 48 calls per day. Additional pages add 48 calls per day each. Admin can request an immediate check from Replenishment, subject to a one-minute cooldown. Normal page loads use PostgreSQL only. RMA quotes and accepted quotes older than `XERO_ACCEPTED_QUOTE_RESERVATION_DAYS` (default 90) remain visible in summary counts but do not reserve stock. The full replacement snapshot is deliberate: a quote that leaves ACCEPTED must stop reserving stock without relying on an unavailable Quote webhook.

The sales-history and contact-access timers now run once per day as recovery reconciliation. They use cached state and `If-Modified-Since` for invoice history; they are not the normal freshness mechanism. Xero Items are not available as a webhook category, so local stock has two bounded paths: the invoice-triggered five-minute worker makes one full Xero Items request only when a customer invoice has changed, while the separate 30-minute timer remains the safety net for stock adjustments and other non-invoice changes. Both use a shared advisory lock and record the Xero allowance headers.

#### Configure the Xero webhook

Manage the Thanda Store Xero API integration at [Xero Developer app management](https://developer.xero.com/app/manage).

1. In the Xero Developer app, create a webhook subscription with endpoint `https://store.thanda.solar/api/xero/webhooks`.
2. Subscribe to **Invoice**, **Credit note**, and **Contact** `CREATE` and `UPDATE` events.
3. Copy the Xero **Webhook Key** into the production PM2 environment as `XERO_WEBHOOK_KEY`, then restart PM2 with its environment refreshed. Do not put this value in Git or expose it in the admin UI.
4. Install and enable the worker unit below. The Xero panel in Admin Settings confirms whether the web receiver key is present, but intentionally never displays it.

The endpoint returns `401` for an invalid signature and `503` if the queue/database is unavailable, which causes Xero to retry rather than losing an event. The queue is idempotent and a later event for the same invoice/contact fetches the current Xero record, not a stale event payload.

```bash
systemctl list-timers thanda-store-xero-stock.timer
systemctl list-timers thanda-store-xero-stock-webhook.timer
systemctl list-timers thanda-store-xero-webhooks.timer
systemctl list-timers thanda-store-xero-contact-access.timer
systemctl list-timers thanda-store-xero-sales-history.timer
journalctl -u thanda-store-xero-stock.service -n 100 --no-pager
systemctl start thanda-store-xero-stock.service
systemctl start thanda-store-xero-webhooks.service
systemctl start thanda-store-xero-contact-access.service
systemctl start thanda-store-xero-sales-history.service
```

The tracked unit templates are in `deploy/systemd/`. Install the stock, webhook, and daily reconciliation timers with:

```bash
sudo install -m 0644 deploy/systemd/thanda-store-xero-webhooks.service /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-webhooks.timer /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-stock.service /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-stock.timer /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-stock-webhook.service /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-stock-webhook.timer /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-contact-access.service /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-contact-access.timer /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-sales-history.service /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-sales-history.timer /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-allowance-monitor.service /etc/systemd/system/
sudo install -m 0644 deploy/systemd/thanda-store-xero-allowance-monitor.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now thanda-store-xero-webhooks.timer
sudo systemctl enable --now thanda-store-xero-stock.timer
sudo systemctl enable --now thanda-store-xero-stock-webhook.timer
sudo systemctl enable --now thanda-store-xero-contact-access.timer
sudo systemctl enable --now thanda-store-xero-sales-history.timer
sudo systemctl enable --now thanda-store-xero-allowance-monitor.timer
```

## Deployment and operations

Production is hosted at `https://store.thanda.solar`.

- **Application checkout:** `/root/thanda-store`
- **Next.js working directory:** `/root/thanda-store/thanda-store`
- **Process manager:** PM2 process `thanda-store`, running the Next.js entry point directly with file watching disabled
- **Reverse proxy and TLS:** Nginx with the Certbot-managed `store.thanda.solar` certificate
- **Supplier timers:** `thanda-store-renogy-sync.timer`, every five minutes; `thanda-store-victron-sync.timer`, every four hours; `thanda-store-victron-orders.timer`, hourly
- **Xero timer:** `thanda-store-xero-stock.timer`, every 30 minutes
- **Xero invoice-stock timer:** `thanda-store-xero-stock-webhook.timer`, every five minutes and no external call when no invoice refresh is pending
- **Xero webhook worker:** `thanda-store-xero-webhooks.timer`, every five minutes, zero external calls when idle
- **Xero contact access timer:** `thanda-store-xero-contact-access.timer`, daily reconciliation
- **Xero sales-history timer:** `thanda-store-xero-sales-history.timer`, daily reconciliation after Xero invoice consent

Deploy a committed change from the VPS with the guarded command:

```bash
cd /root/thanda-store
bash deploy/deploy-store.sh --check
bash deploy/deploy-store.sh
```

The command reads the local Xero health note, refuses dirty tracked source or a divergent Git history, and uses a lock to prevent overlapping deployments. It stops the Store while Next.js replaces `.next`, builds the fetched `origin/main` commit, restarts PM2, and verifies the login page and its CSS before removing the previous build. This creates a short planned interruption during the build rather than serving a half-built page. If the build or health check fails, it restores the previous commit and build and attempts to restart it. A changed lockfile uses `npm ci`; ordinary source changes do not reinstall dependencies. Runtime product images remain in place.

The deployment keeps the previous build and dependencies in `.next.predeploy` and `node_modules.predeploy` until the new Store passes its checks. A rollback can leave timestamped `.next.failed.*` and `node_modules.failed.*` directories for inspection. Keep these directories out of TypeScript and Git so a retry checks only the application source.

PM2 must run `node_modules/next/dist/bin/next start` directly with watch disabled. Running `npm run start` through a shell wrapper or enabling PM2 watch can leave an orphaned Next process on port 3000 when a build changes files. The deploy command checks this setting before stopping the service.

Verify after deployment or a recovery:

```bash
pm2 status thanda-store
curl -I https://store.thanda.solar/login
journalctl -u thanda-store-sync.service -n 50 --no-pager
journalctl -u thanda-store-xero-stock.service -n 50 --no-pager
```

Do not commit generated thumbnails, token files, credentials, `node_modules`, or Next.js build output. Product thumbnails are server-generated runtime data under `thanda-store/public/product-images/`.

### Authentication

For the scheduled Renogy worker, see [automatic login and authentication alerts](#automatic-login-and-authentication-alerts).

The older browser-token helper scripts are for debugging only. Do not use browser token sniffing as the production refresh mechanism.

## Victron sync

Run a lightweight Victron price/stock sync:

```bash
cd thanda-store
npm run sync:victron
```

The Victron sync:

1. Fetches and validates the complete paginated `/api/v1/products/?format=json` catalogue from E-Order. No quarterly PDF, extracted SKU file or `VICTRON_ALLOWLIST_FILE` setting selects products.
2. Refreshes every existing Store Victron row that E-Order returns, including hidden, regional-review and previously imported items. Eligibility affects discovery of new Store products, not maintenance of existing records. Missing supplier records retain their previous evidence rather than becoming a fabricated fresh zero.
3. Discovers new Store products by matching current E-Order articles to the complete, successful saved **Thanda** tracked-inventory snapshot, observed within the last 120 minutes. This reads `thanda_inventory_evidence` locally; it does not request Hub or Xero data. South African panel exclusions, regional eligibility and recorded approvals, valid pricing, phase-out and retail-packaging duplicate checks still apply. A cold, stale, failed or incomplete inventory cache defers new discovery with a reported reason while existing Store products continue to refresh.
4. Uses `all_stock_by_warehouse.af_sa_inzuzo` when available for South Africa warehouse stock. A zero quantity is `Out of stock / not available`; E-Order product responses currently do not supply a reliable inbound-shipment ETA.
5. Stores the Victron account price as distributor cost and calculates recommended retail excluding VAT as `price / VICTRON_THANDA_DISCOUNT_FACTOR`.
6. Upserts PostgreSQL records keyed by `(supplier, sku)` with `supplier = 'victron'`, retaining valid saved media and protected manual photographs. It scans all E-Order rows for explicit succession markers into the existing `victron_sku_successions` table; historical family demand uses the same resolver as before.
7. Processes at most five due missing-photo records per normal run. Persistent per-SKU due dates and backoff prevent one supplier record with no photo from blocking the rest. Products with local stock, then supplier stock, then newly added products receive priority. Media outcomes are recorded separately; an image failure does not mark a successful basic catalogue/stock refresh as failed.

**Victron catalogue review** remains the place to approve new Xero definitions and regional eligibility. A confirmed new tracked Thanda item can enter Store discovery after the existing Xero stock job imports its complete saved Items snapshot. Browsing, catalogue review and cart uploads do not fetch missing photos or supplier data. A supplier-only global catalogue entry does not automatically become a Store listing.

### Victron shipment and backorder planning

#### Victron API budget and diagnostics

Every production catalogue/order/tracking request uses `victron-http.mjs`.
PostgreSQL serialises requests per credential fingerprint (no credential is
logged), spaces request starts by at least one second, and stores cooldowns by
catalogue/orders/tracking scope. Numeric and HTTP-date Retry-After values are
honoured; a 429 without a usable header pauses for one hour. Set
`VICTRON_ACCOUNT_WIDE_COOLDOWN=1` in both web and supplier service environments
only if Victron confirms a shared account restriction. Redirects are refused
rather than forwarding credentials to an unexpected host.

Catalogue: six scheduled runs/day. At the current 1,174-product catalogue and
250 rows/page, the basic fetch uses five requests/run, or 30/day. Missing-media
maintenance adds zero to five extended requests/run, or zero to 30/day: up to
60 catalogue/media requests/day at this catalogue size. The shared hard cap is
20 requests/run (120 scheduled requests/day at six runs, not a provider quota), including basic
pages and media. Actual pagination is measured in the usage ledger. Starts are
spaced by at least one second; each request has a 20-second timeout. Manual
catalogue retry is limited to one attempt per 15 minutes, uses the same advisory
lock/cooldown, and times out after 50 seconds. Explicit manual attempts are additional
to the scheduled daily figures and obey the same per-run cap. Extended maintenance also processes
at most five due media records; it does not walk the entire catalogue. Orders:
normally 2 calls/run = 48/day, plus new invoice details and
uncached tracking pages, capped at 80 requests/run including retries. Manual order
attempts require five minutes between starts. A 5xx order request has one retry;
429 never retries in-place. Successful EPX resolutions are reused until their
source URL changes; other successful tracking-page checks are cached for 24h.
Cart uploads and status/page reads make zero provider calls. Account allowance
remains unverified; these are application safeguards, not promised headroom.

Data health shows a rolling 24-hour breakdown by component, trigger and endpoint,
recent 429/transport failures, returned quota headers and persisted retry dates.
New transport failures retain only a fixed, non-sensitive cause category (redirect,
DNS, TLS, connection, timeout, interrupted response or unknown); old entries have
no recorded cause. This changes no request schedule, retry or API budget.
The ledger retains 30 days (pruned at catalogue runs). Interrupted requests remain
`started`, so attempted traffic is not silently lost. Normal cooldown skips do not
overwrite the previous sync result or pretend to be a fresh failure. The stock
freshness window is five hours to accommodate the four-hour catalogue timer.

When deploying these schedules, install the checked-in `thanda-store-victron-sync`
and `thanda-store-victron-orders` service/timer pairs to `/etc/systemd/system/`,
run `systemctl daemon-reload`, restart the catalogue timer, and enable/start the
orders timer. Run `node scripts/init-victron-http.mjs` with the supplier environment
loaded to initialise tables and preserve the legacy cooldown before enabling jobs
or manual retry. Do not manually trigger a
supplier sync simply to verify deployment.

Provisional E-Order cart HTML uploads make zero supplier/Xero calls (including
cold-cache uploads and retries). All parsed SKU quantities are saved in one
transaction. The existing succession-family resolver applies matched quantities;
unmatched lines remain saved and visible, and are reconsidered on each report
reload as the local catalogue changes. Unknown lines never fabricate stock or
silently reduce Suggested. Catalogue enrichment remains the scheduled job's job.

Replenishment's Data health section owns source-wide sync/freshness warnings. Its
New changes badge compares issue states and affected items, not refresh timestamps;
opening the section acknowledges it for this browser tab session. Unresolved
issues remain in the section and resolved issues clear on the next report reload.
Row warnings are reserved for missing item data and overdue inbound balances.
Unknown required quantities still withhold Suggested. This display uses stored
report data only and adds no provider requests.

`npm run sync:victron-orders` makes two normal calls per run: one Shipments
request and one Backorders request. At the hourly production cadence this is 48
requests per day, plus one invoice-products request for each invoice not seen
before. Previously imported invoices are served from PostgreSQL and are not
requested again. Victron has not published an allowance for this account and
successful responses currently expose no quota headers, so the job remains
hourly, uses a 20-second timeout, retries a transient server failure once, and
stops on `429 Retry-After` rather than polling.

The first successful run chooses its cutover from the earliest E-Order shipment
matching an already-open local inbound order; if there is no match it starts at
the current date. `VICTRON_ORDERS_CUTOVER_DATE=YYYY-MM-DD` is an optional
operator override. The chosen date is persisted. Orders after the cutover and
any matching open local orders are imported idempotently by order and invoice
number. Existing received quantities are never reduced or inferred from an API
status. A newly observed billed quantity above the recorded receipt reopens the
remaining balance for physical confirmation.

Backorders replace the previous API snapshot on every successful run. A line
cleared by an administrator stays hidden until Victron stops returning it;
after it disappears, a future reappearance is treated as new. Replenishment
subtracts an open inbound balance for the same order and SKU replacement family
before counting a backorder, preventing the same unit from being counted twice.
Packing-list PDFs and shipment serials are not used to confirm receipt. RMA
references are excluded before any expected quantity is imported.

Images and documents come from the heavier `/api/v1/products-extended/<SKU>/`
endpoint. The normal four-hour sync repairs up to five due missing photographs.
For intentional maintenance of up to five due records, including previously
enriched products, use:

```bash
cd thanda-store
npm run sync:victron:extended
npm run sync:victron:extended -- --media-sku ORI121221040
```

The SKU option changes priority only; it never bypasses due dates, the five-record
media cap, the shared request cap, schedule gates or supplier cooldown. Successful
media checks retain a next-check date; failures and a confirmed absence of media
have a persisted retry date. Existing valid images, documents and descriptions
survive empty/malformed responses and request failures. Manually managed photos
are protected. Missing media remains visible as a separate maintenance outcome,
without converting a successful basic stock/price import into a failure.

There is no new timer, unbounded backfill, in-run retry loop, Xero scope or Xero
request. A `429` stops work and retains the supplier's `Retry-After` deadline in
the existing controller. The account's published allowance remains unknown;
returned limits and cooldowns take precedence over these application ceilings.

For a manual full supplier recovery, use:

```bash
cd thanda-store
npm run sync:all
```

This runs Renogy and the lightweight Victron sync sequentially. It is not the production schedule. Do not add a separate media timer; bounded missing-media repair is part of the existing Victron schedule.

### Quarterly Victron PDF verification

Use each official quarterly announcement and ZAR PDF to verify E-Order prices,
new products, phase-outs and article-number changes. Quarterly files never
control Store selection, stock, media refresh or Xero prices. E-Order remains
the operational supplier authority and catalogue review owns Xero decisions.

1. Save the new Victron South Africa ZAR price-list PDF somewhere local, for example `~/Downloads/Pricelist_Victron_SAR_2026-Q4_Web.pdf`.
2. Optionally extract a reference SKU list for comparison; the command retains its legacy name:

```bash
cd thanda-store
PYTHON=/Users/warwick/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3 \
  npm run extract:victron-allowlist -- \
  ~/Downloads/Pricelist_Victron_SAR_2026-Q4_Web.pdf \
  data/victron-zar-2026-q4-skus.json
```

3. Compare reference SKUs and prices with the complete saved E-Order catalogue, then investigate discrepancies and announced replacements. An announcement alone does not create a succession or prove that stock is zero.
4. Record the quarter, source, checks and discrepancies under **Quarterly sanity check** in Victron catalogue review. Resolve item decisions through its normal workflow.
5. Retain reference files when useful for audit. Do not configure `VICTRON_ALLOWLIST_FILE` or run a supplier sync merely to apply a quarterly list: runtime selection does not read those files or that setting.

## Known limitations and next operational work

- Draft quotes are intentionally not treated as orders. Quote acceptance, invoicing, credits, fulfilment, and quote-status syncing remain future workflow work.
- Hubble availability is still a manually seeded string; there is no administrator control for changing it.
- Supplier and Xero job failures are available in systemd logs, but no external alerting or admin sync-health view exists yet.
- A product thumbnail is generated after its first authenticated catalogue load. Use the batch thumbnail command after a bulk import when every thumbnail must be prepared before users browse.
- Credentials must stay in root-readable environment configuration and token files must remain mode `0600`. Rotate any secret that has ever been committed or shared outside its intended operational boundary.

See [CHANGELOG.md](CHANGELOG.md) for the production-facing change history.

## Customer quote reliability, product details and API

See [Customer commerce](docs/customer-commerce.md) for the local quote ledger and notification worker, contact pricing migration, product resources, API access and deployment checks.

Generated cart and copied quotes include availability in each item's description:
Thanda stock is subject to prior sale, Renogy supplier stock has an estimated
2-4-working-day lead time, and Victron ZA stock an estimated 5-7 working days.
Partial stock is stated separately from the balance. Reliable later E-Order
backorder dates remain qualified estimates; insufficient or overdue evidence
uses availability on enquiry. See [quote availability rules and API budget](docs/customer-commerce.md#quote-availability-and-lead-times).

### Mobile navigation

Below 1,024 CSS pixels, **Menu** and **Cart** stay at the bottom of the catalogue. User managers also have a **[View as customer](#quote-on-behalf-of-a-customer)** shortcut. The menu opens Accounts, API access and authorised admin destinations. On other phone screens, the search icon opens product search so you can use the page’s own search directly. In customer view the pinned customer banner takes priority and product search stays beside the logo.

Tap a product name or image for details. In the cart, use plus and minus for single units or type a quantity from 1 to 999 and tap **Save**. Finish or cancel an edit before requesting a quote. If the initial cart read fails, **Retry cart** repeats the Store read. In Accounts, choose a document type, search by number or reference, and use the actions on its card to open a PDF, respond to a quote or copy it.

Inventory planning, inbound orders, minimums and catalogue comparisons switch from tables to labelled cards on narrow screens. In replenishment, use **Find SKU or name**, select a sort field and change direction with the adjacent button. Expand **Stock, targets and prices** for details normally shown on hover. Data health and product editing support touch as well.

The signed-in header shows the login email and company. The catalogue, header, account menu and customer banner share one in-memory `GET /api/session` result without storing identities in the browser or polling. A failed check shows **Sign-in details unavailable** and a retry control. A confirmed expired session offers **Sign in**. Public sign-in, recovery and enquiry pages do not load this identity. The layout changes add no external provider requests.

#### Check the phone layouts locally

From `thanda-store/`, install the development dependencies and Playwright WebKit (`npx playwright install webkit` on a supported host). Run `npm run build` followed by `npm run test:mobile`. The WebKit test serves the build on loopback, intercepts API requests with synthetic data and checks 320 and 390 pixel widths. It covers a long company selection, customer search, entry from Companies, cart identity, text field sizes and the return button after scrolling. Use `node --test test/*.test.mjs` for the regular suite, including rejected and cancelled customer-view changes.

For a device check, use a test account in a non-production environment. Open the keyboard, rotate with the cart open, check the bottom controls, and verify that focusing search, quantity and reference fields preserves the page scale. Pinch zoom remains available.

### Daily Victron catalogue and Xero cost review

Admin → Victron catalogue review adds daily comparison for both companies, reviewed cost batches, new-product creation, manual archive candidates and quarterly sanity-check records. E-Order remains the price authority. See [workflow, API budget and enablement](docs/victron-catalogue-review.md). Store discovery uses current E-Order evidence, fresh saved Thanda tracked inventory and eligibility decisions; quarterly lists are verification references only.
