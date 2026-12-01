# Daily Victron catalogue review

Admin → **Victron catalogue review** compares the complete saved E-Order catalogue
with complete, tenant-isolated Xero Item snapshots. E-Order is the operational
catalogue and price authority. Quarterly announcements, PDFs and extracted SKU
files are verification references only; no quarterly list controls product
selection, supplier updates or media maintenance. New Xero inventory candidates
are reviewed here before any Xero write.

## Store discovery and supplier media

The existing four-hour supplier sync refreshes every existing Store Victron row
that the complete E-Order response contains, including hidden and regional-review
products. For new Store listings it matches current E-Order articles against the
complete, successful saved Thanda tracked-inventory snapshot, observed within
120 minutes. Regional eligibility and recorded approvals, panel exclusions,
pricing, phase-out and retail-alias duplicate checks still apply. Cold, stale,
failed or incomplete Items evidence defers new discovery with a reported reason;
existing Store products continue to refresh. The check uses local
`thanda_inventory_evidence`, with no extra Hub or Xero request. A newly approved
tracked Thanda item becomes a discovery candidate after the existing stock import
saves its complete Items snapshot. Sensible's inventory alone does not establish
a Thanda Store listing.

Missing photos receive bounded maintenance during the same normal sync: up to
five due products per run, prioritising local stock, supplier stock and recent
additions. Persistent per-SKU due dates and backoff keep a product with no supplier
photo from starving the queue. Manual extended maintenance is also bounded to
five due records; `--media-sku <SKU>` changes priority without overriding caps or
cooldowns. Existing valid images, documents and descriptions survive an empty
or failed response, and protected manual photographs are skipped. Media outcomes
remain separate from basic catalogue/stock success. The complete E-Order scan
continues to populate explicit replacements in `victron_sku_successions`, with
no second map or change to historical family demand.

See [supplier sync and media budget](../README.md#victron-sync) for commands,
the cache freshness requirement and request ceilings.

## Product text checks

Choose **E-Order vs Store text** to compare the same article code across the two
saved sources. The E-Order listing title is compared with the Store name.
Long descriptions are compared when both sources have one. Extended
descriptions are observed through the existing media refresh queue. The
comparison ignores a leading `Victron`, the added `*120V*` label, and
whitespace differences.
The sync retains the previous text and date of its most recent change to
each name or description, so you can still review a change after it reaches
the Store. Existing manually managed names and descriptions keep their edits.

Choose **Xero description prefixes** for Thanda or Sensible to review existing
sales and purchase descriptions that need the prefix. The check uses literal
Victron SKUs identified by the saved E-Order catalogue, Store listing or
recorded Victron replacement history.
Export **Items** from the same organisation in Xero and upload that CSV using
**Prepare Xero description CSV**. The prepared file contains the rows with
proposed changes and preserves the original item codes, prices and other
columns. The export's item name, prices and account codes are checked against
the saved Xero items for that company. Rows with differences in those fields
or conflicting sales or purchase descriptions are skipped. Upload the result
to Xero and verify the expected update count and zero new items before
confirming. See [Xero’s bulk item update process](https://central.xero.com/0/article/Update-or-delete-an-inventory-item).

The text checks use the previously fetched supplier and company snapshots.
The CSV preparation queries the saved review only. Both add zero E-Order,
Hub or Xero requests per run or day, with no backfill, retry or quota impact.

## Data health and catalogue decisions

This page owns Victron product additions, cost changes, eligibility acceptance,
90-day ignores and archive-candidate decisions. Data health has one link to this
page and no separate Victron item list or work count. Excluded, silenced and
ignored products remain here. Exact-SKU links using
`company=thanda-solar&sku=<literal SKU>` still select the saved proposal and
category. A predecessor or R retail code is not silently substituted with another
family member. If no exact proposal is saved, the page explains that absence and
offers **Compare saved records**; absence from the comparison never proves the
item is present in Xero.

Data health retains stock-source errors, tracking problems, stock unknowns and
overdue observations. Individual source evidence stays under collapsed
**Technical details** and in its diagnostic download; this is not a second
catalogue queue or an instruction to add every missing definition. No data is
changed to manufacture healthy or zero stock. LoRa review stays separate, with
its panel hidden when empty. Prior review/lifecycle/audit records remain stored.

Data health and Replenishment use the same local **inventory-required /
catalogue-only / uncertain** assessment for Thanda. An absent article with no
recorded stocking requirement is catalogue-only only after complete current
Items and stocking-source evidence. This is information, not a stock-record
task or proof of physical zero. Current/prior tracked items, positive retained
stock and recorded activity/commitments still require usable inventory records,
including hidden or retired predecessors. Inactive successor definitions do not
invalidate a known predecessor family balance. ZA stock and 90-day ignores affect
catalogue review, never this inventory assessment. A confirmed completed Xero
archive can release dated historical requirements after a later complete absence
observation; active obligations and unresolved creation outcomes remain required.
See [stock policy and API budget](../README.md#stock-freshness-and-data-health).
The old Data health creation/stock-review requests are rejected locally with a
clear catalogue link before any product lookup or Hub request. There is no
parallel Victron creation preview, and existing audits are retained.

## Pricing and approval

- Thanda purchase cost: normal E-Order `price`, explicitly in ZAR, excluding VAT.
- List price: use E-Order `enduser_price_zar.price` when present. If missing,
  calculate it as normal E-Order Thanda cost ÷ **0.525**, rounded to cents.
  Calculated list prices are labelled in the review.
- Sensible purchase cost: list price × **0.60**, rounded to cents.
- The same explicit-or-calculated list price initialises new-item selling prices.
- Do not use quantity-break prices. Missing/zero/non-ZAR account costs and invalid
  supplied list prices still require review; the fallback applies to missing list prices.
  Prices must be finite numbers or ordinary decimal strings, positive, below
  R10,000,000 and expressible in cents. Booleans, arrays, hexadecimal/exponent
  strings and excess decimal precision are rejected. The same bounds apply to
  calculated list prices and to the Hub's independent validation.
- Existing products have separate **Cost changes** and **Selling prices** comparisons.
  Cost updates change only `PurchaseDetails.UnitPrice`, preserving live purchase
  accounting/tax fields and all selling/stock fields. Selling-price updates change
  only `SalesDetails.UnitPrice` to the verified catalogue list price, preserving live
  sales account/tax settings and all purchase, stock, tracking and descriptive fields.
  Both comparisons run even when the other amount already matches. The same literal
  SKU can therefore have a cost proposal and a separate selling-price proposal.
- **Selling prices** shows the current Xero selling price, catalogue list price and
  difference, all excluding VAT. Matching prices are omitted. **Review selling price**
  opens the company/SKU and exact before/after amounts in that row. Confirm with
  **Update Xero selling price**.
  Both decreases and increases can be reviewed. A known zero existing selling price
  can be corrected; missing, disabled or invalid selling configuration stays visible
  with a blocker when a price differs or is unknown. Blocked rows cannot be selected.
  Exact Xero item identity is required.
- New products: reviewed tracked definitions with zero opening-balance writes and
  list selling price. Account mappings: Thanda inventory 631, COGS 311, sales 201;
  Sensible inventory 630, COGS 310, sales 200; INPUT3/OUTPUT3. Hub checks active
  account types and tax mappings before creating. Existing cost updates require
  write permission and preserve the item's current account and tax fields; they
  do not depend on the account defaults used for new products.
- Click **Update** on a cost-change row to apply the displayed purchase cost immediately,
  without a second confirmation. The row shows progress and the outcome.
- Click **Add to Xero** on a new-product row to create the displayed definition.
  Its purchase cost and initial selling price are shown before adding.
- Creation previews start with `Victron`, or `Victron *120V*` for 120V-only
  models. They spell out `<` and `>` as `before` and `after`. The Hub uses the
  full text for the Xero sales and purchase descriptions and shortens the item
  name to fit Xero's 50-character field. Existing Xero items receive price
  updates through the ordinary price review.
  Creation still uses one Items preflight `GET` and one create-only `PUT /Items`
  per approved single item or batch, with the existing quota checks. The label
  adds zero supplier, Hub or Xero calls per action and zero scheduled calls.
- Select up to 50 cost changes, selling-price changes or new products in one company
  and confirm the batch. Additions, costs and selling prices are separate selections.
  **Review selected selling prices** opens the same inline confirmation panel as cost changes.
  The selected rows stay checked in the comparison table below the confirmation button.
  Confirm the batch to send the update to Xero. New-product confirmation shows the
  initial cost, list selling price and zero opening balance.
  There is no automatic Xero writing in scheduled jobs.
- Changed proposals are rejected before any Xero request, with the number of affected
  selections shown. The page clears rejected selections and reloads the saved comparison
  for a new selection; it never automatically retries a write. Mixed-company selections
  have a separate error.
- Applying an update refreshes the comparison from saved evidence. Supplier and Xero
  evidence must be complete and less than 24 hours old. The Hub then checks the
  exact live item IDs and the reviewed cost or selling price before dispatch. Any mismatch stops the
  whole proposed batch before its write.
- A price selection compares company, literal SKU, item ID, price type and before/after amounts.
  Stock movement, description changes and refreshed observation timestamps do not
  invalidate an unchanged cost or repeat its alert. Creation and archive reviews
  retain their relevant descriptive, pricing and stock checks. Freshness is always
  checked separately and is never waived by a matching selection.
- Solar panels are excluded for South Africa by article prefix: `SPM`
  (monocrystalline) and `SPP` (polycrystalline). The broad E-Order category
  **Solar panels and cables** also includes `SCA` cables/connectors and `SLS`
  SolarSense products; those prefixes are not panels and are not excluded by
  this rule. Store catalogue review and the Hub write
  guard use the same prefix rule. Solar-home-system products still require
  regional review. The original supplier observation is retained.
  Retained unavailable panel records form a quiet watch list; they do not need
  to be created in Xero simply to remain monitored. If a panel is absent from
  E-Order and has no corresponding Xero item, it is information rather than an
  archive task. If it returns to E-Order, the existing sync records its new
  membership and stock. Positive literal ZA stock makes it a counted **Needs
  review** candidate, but panel writes remain blocked in both the Store and
  Hub. Confirm South African supply before implementing a coordinated exception;
  do not enable an Add button against a Hub that will reject the prefix.
- Pricing applies to literal article codes, never across a successor family.
  `victron_sku_successions` provides predecessor/successor labels; the shared
  resolver recognises R packaging aliases and prevents automatic duplicate creation.

## Daily work indicator and archive candidates

Store browsing and inventory planning use one item per confirmed Victron
replacement family. The current visible article represents that family; observed
owned stock from predecessors remains available without any Xero stock transfer.
Retail aliases are counted once per stock article. Search also matches the older
codes, and the listing explains the combined stock. If a member's quantity is
unknown, a positive observed subtotal is shown as **at least** that amount;
Replenishment still withholds an exact recommendation for genuinely unknown
required balances. Carts and quotes resolve the actual original article and
price. Hidden predecessor stock is accessible only through an otherwise visible,
authorised confirmed family. Accounting exports keep literal article balances.

An explicit article-code marker is required for a replacement. Free-form advice
such as “If 0, order Cerbo GX MK2” is not an article-code relationship. Existing
word-only entries are ignored by the canonical readers and no new ones are
imported. Venus GX is a separate product, with no automatic Cerbo substitution.
Complete E-Order absence retires its purchasing/listing status; observed positive
Thanda stock can still be sold under the Venus GX code. Xero archival remains a
separate reviewed action.

After a confirmed Thanda addition or recorded archive, the existing stock
importer is queued. Data health recognises recent additions from their confirmed
audit outcome, shows them as waiting for an older saved stock snapshot, and does
not tell staff to create them again. Stock stays unknown until imported. The
queue survives older Hub snapshots and changes made during an active import.

The daily timer runs at 07:00 Africa/Johannesburg. The Admin menu orange dot is
an outstanding-work indicator: it appears only when either company's **Cost
changes**, **New products** or counted **Needs review** queue has entries. Archive
candidates, comparison errors and overdue runs do not independently light the
dot. Errors and overdue warnings remain visible on the catalogue page. The dot
clears when the counted work is resolved or ignored; acknowledgement cannot
hide outstanding work, so the acknowledgement button is no longer shown.
No email delivery or recipient configuration is included.

The company dropdown shows **Thanda (N)** and **Sensible (N)**, where each total
is that company's cost changes + new products + counted review candidates.
The change-type dropdown order is **Cost changes**, **New products**, **Needs
review**, then **Archive candidates**. Its counts and company totals come from
the same server calculation as the menu dot, before search or archive-status
filtering. Archive rows remain available but never contribute to a company total.
Counts refer to individual saved proposals, not replacement-family stock totals.

**Needs review** counts only held products with positive stock in Victron's ZA
warehouse. These review candidates appear first, sorted by SKU. Products with
zero or unknown ZA stock remain listed below as **Silenced**, with the reason
for their hold; they do not contribute to the dropdown count or change alerts.
Unknown remains labelled **Unknown**, never zero. This only prioritises the
review queue; an administrator resolves candidates using the row actions.

- **Add to Xero** accepts the displayed eligibility advice and creates a missing
  item at its displayed purchase cost and initial list selling price.
- **Update** accepts the advice and changes an existing item's purchase cost to
  the displayed proposal. **Keep in Xero** accepts advice for an existing item
  whose saved cost already matches; it makes no Xero request. The page identifies
  existing items so they are never presented as missing products.
- **Ignore for 90 days** removes the review candidate from the count and change
  alerts for that company and literal SKU. It stays visible with its expiry date.
  **Undo ignore** brings it back immediately. The next daily/manual comparison
  after expiry returns a ZA-stocked item to the active review queue. Stock arriving
  during the ignore period does not end it early.
- Acceptance applies only to the displayed regional advice. A changed advisory
  reopens review. Pricing errors, solar-panel
  prefixes, duplicate packaging, phase-out creation and disabled or unknown
  purchasing status remain independent blockers. Hard-blocked rows show their
  reason and still offer ignore; they cannot be added or updated through review.
- Decisions are audited in `victron_catalogue_events` with actor, company and SKU.
  Acceptance is saved only after a confirmed Xero result, or locally for **Keep
  in Xero**. Unknown/rejected writes never accept eligibility. The latest approval
  and ignore/undo events supply durable state without a second decision table.
  Ignore expiry uses the database's event time plus 90 days. An ignore applies
  only to review rows; it cannot suppress later normal price or archive changes.

ZA stock comes exclusively from each literal article's
`all_stock_by_warehouse.af_sa_inzuzo`. Xero/company stock, other warehouses,
generic supplier stock, successors and retail siblings do not contribute.
The next daily comparison, or **Compare saved records**, promotes a silenced
item automatically when the saved ZA quantity becomes positive. Supplier data
continues to refresh on its existing four-hour schedule. Changes between positive
quantities do not invalidate an approval; a candidate returning after a silenced
comparison is counted again and restores the work indicator. Failed or overdue
comparisons preserve prior rows and show a separate data warning on the page.

After deploying this change, run one saved comparison to populate ZA quantities
and review actions, and replace old category-based exclusions in saved rows.

A missing product becomes an archive candidate after two distinct complete daily
supplier observations. A failed/empty/incomplete fetch cannot establish absence.
Stock zero alone does not establish discontinuation. An explicit replacement or
“Available until stock 0” marker plus confirmed supplier zero stock also qualifies
for the manual archive checklist. Xero archival is a **manual
checklist**, not API deletion or disabling purchase/sale fields. The operator must
check outstanding orders and complete archival in Xero. Recording completion
requires confirmed retirement, a valid item identity and a fresh saved comparison
with tracked stock exactly zero for that literal SKU in the selected company.
It is audited. The record hides only that company's current retirement/absence
episode while those retirement and tracked-zero conditions remain verified.
Positive or unknown stock, or unverified inventory tracking, returns the item to
the checklist. Renewed supplier availability resets the retirement episode.

**Archive candidates** has an **Archive status** filter, defaulting to **All pending
checks**. Its counts cover the selected company's archive rows before the SKU/name
search. The five groups are mutually exclusive:

- **Ready to archive in Xero:** supplier retirement/absence evidence is sufficient,
  the exact Xero item identity is available, inventory tracking is confirmed and
  the saved literal quantity in this company is numeric zero. The comparison must
  be fresh and have no error. This is the list for manual final checks; it does not
  confirm physical stock, outstanding orders or completed archival.
- **Waiting for supplier evidence:** retirement/absence evidence is not yet
  sufficient. A zero company quantity does not bypass that requirement.
- **Non-zero stock:** supplier retirement is confirmed but this tracked SKU has
  positive or negative stock. Positive balances show **Stock remains**; negative
  balances show **Stock needs checking** and must be resolved. A successor's zero
  balance never clears a predecessor's remaining stock.
- **Stock or item needs checking:** the exact Xero item identity, tracked status
  or quantity is missing or invalid. Rows explain **Xero item needs checking**,
  **Stock needs checking** or **Stock unknown**. Untracked zero is not verified
  stock zero, and missing/invalid quantities are never converted to zero.
- **Refresh saved comparison:** the comparison is overdue or has an error.
  Previously saved candidates remain visible, but none can be treated as ready
  until **Compare saved records** succeeds with current complete evidence.

Direct links can select the archive list without a SKU:
`/admin/victron-catalogue?company=thanda-solar&kind=archive`. Non-archive views
show a separate **Review archive candidates (N)** button whenever work remains,
alongside **Retired items with zero stock (N)**. The latter opens the selected
company's **Ready to archive in Xero** list directly; its count uses the same
identity, tracked-zero, retirement and freshness checks as each row. This is a
human-readable list in the existing page, with exact SKU, company and replacement
context; it does not group stock across a replacement family or create an export.
The company total and orange menu dot cover cost changes, selling-price differences, new products
and active Needs review candidates. **Thanda (0)** and **Cost changes (0)** do not
mean archive work is complete. Completion comes from the operator's recorded
archive confirmation for the same company and absence episode.

Changing the company, change type, archive status or search resets the visible
page size and any open completion confirmation. Rows show company stock,
**Tracked in Xero**, **Untracked in Xero** or **Tracking unknown**, status and the
specific blocker. The staff checklist requires checking current physical/Xero stock,
stock value discrepancies, open orders, inbound deliveries, unfinished/repeating
transactions and the correct replacement SKU. Complete archival in the same Xero
company before recording completion here; the page does not verify orders or
actual Xero archival. Repeated comparisons of the same saved supplier observation
cannot satisfy the two-date absence rule. Filters and counts use saved rows only,
with no provider calls or changes to archive eligibility.

### Xero archive API verification — 8 October 2026

The official Accounting API [Items operations](https://github.com/XeroAPI/Xero-OpenAPI/blob/fd9d44b04bf4934a7509b8e7ece51a9e0e462e4f/xero_accounting.yaml#L8892)
and [Item schema](https://github.com/XeroAPI/Xero-OpenAPI/blob/fd9d44b04bf4934a7509b8e7ece51a9e0e462e4f/xero_accounting.yaml#L22661)
provide no archive/restore operation or archived-state field. This is a check of
the supported public contract; no authenticated Xero probe was made.
[DELETE](https://developer.xero.com/documentation/api/accounting/items/#delete-items)
is irreversible and cannot delete tracked items with the documented transaction,
opening-balance or adjustment history. Setting `IsPurchased`/`IsSold` false is
also different from archival and clears corresponding details. Actual archival
therefore remains in Xero's interface; Store only records manual completion.

The official announcement and PDFs are quarterly sanity-check evidence, never
operational selection or pricing inputs. Record the quarter, document reference, checks and
discrepancies in the page. Q4 2026 announcement (1 October) highlights immediate
Venus GX end of life, gradual Lithium Smart phase-out, article-number changes and
November EV charger launches. These are review prompts, not automatic SKU mappings
or instructions to archive. PDF price extraction/comparison remains a manual check.

## Enablement (not performed by local implementation)

1. Deploy the companion Hub `victron_commands` router and the Store changes.
2. Provision a dedicated Hub caller for `thanda-solar,sensible-solar` with only
   `read,victron:write`; set its secret as `XERO_CATALOGUE_HUB_TOKEN` in the Store
   server environment and `/etc/thanda-store-xero.env`. Do not broaden the ordinary
   Thanda caller or expose this token to the browser. `XERO_HUB_URL` is also required.
   Both Xero organisations must separately consent to explicit item management
   (`accounting.settings`). Reconnect using Sensible Cloud's existing Thanda and
   Sensible connection links; the Hub requests this scope alongside existing
   permissions and only records it as granted after a successful Xero callback.
   Missing consent blocks item commands locally, before any Xero request.
3. The next complete supplier sync saves the full catalogue evidence. It adds no
   supplier calls. Tables initialise idempotently on sync/review.
4. Run `npm run review:victron` with both supplier database and Xero Hub environments.
   Confirm the saved comparison, charts of accounts and price source against a
   small October sample before applying a reviewed batch.
5. Install the checked-in `thanda-store-victron-review.service` and `.timer` using
   the project's authorised deployment procedure. The service reads supplier and
   Xero environment files. Enable/start the timer only after the first comparison.
6. Archive candidates must still be archived in Xero before recording completion.
   The Admin menu indicates counted catalogue work; use the audit history to review
   approvals and quarterly checks.

For the selling-price review release, deploy the Hub command support before the
Store controls. Run **Compare saved records** once after deployment to populate
selling-price rows, inventory-tracking evidence and each company's Xero observation
time. Legacy saved archive rows without that evidence remain held. A recent local
comparison cannot make old supplier or Xero observations current: the source
observations must remain within 24 hours as well as the existing comparison-age
limit. This release alone does not change Xero prices, existing quotes or archives;
each price correction still needs explicit approval in catalogue review.

## API budget and failure behaviour

Official contract checked against Xero OpenAPI `xero_accounting.yaml` and the
OAuth scopes reference on 2026-10-06. Xero's guide lists Items under both invoices
and settings, but the production grant with invoice access and read-only settings
received HTTP 401 on item writes. The catalogue now requires explicit
`accounting.settings` consent; it does not infer item-write readiness from invoice
access. Existing Hub caller capabilities remain unchanged, and reconnecting never
marks requested permissions as granted before Xero actually returns them.

| Path | Upstream calls per run | Scheduled daily cost |
| --- | --- | --- |
| Store render, menu alert, audit | 0 | 0 |
| ZA review ordering, counting and silencing | 0; uses saved catalogue during existing comparisons | 0 additional |
| Ignore / undo / Keep in Xero | Saved Hub pages only; **0 Xero**, **0 supplier** | 0 additional |
| Review candidate Add / Update | Existing single-item audited create/update command: 1 filtered Items check + 1 write | Only on the row action |
| Full catalogue evidence save | 0 additional; uses existing validated catalogue fetch | 0 additional |
| Store discovery from saved Thanda inventory | 0 supplier, Hub or Xero; local complete Items evidence only | 0 additional |
| Scheduled missing-media repair | 0–5 extended E-Order requests within the shared 20-request run cap | 0–30 additional at six runs/day; no new timer |
| Compare saved Items | Up to 50 local Hub pages per company, 1,000 items/page; **0 Xero** | 0 Xero |
| Confirm 1–50 cost updates | 1 `GET /Items` + 1 `POST /Items` batch | Only on approval |
| Confirm 1–50 selling-price updates | 1 `GET /Items` + 1 `POST /Items` batch | Only on approval |
| Confirm one selling-price update | 1 filtered `GET /Items?where=Code=="…"` + 1 `POST /Items/{ItemID}` | Only on approval |
| Click Update for one cost change | 1 filtered `GET /Items?where=Code=="…"` + 1 `POST /Items/{ItemID}` | Only on approval |
| Create one item | 1 filtered `GET /Items` + 1 create-only `PUT /Items` | Only on approval |
| Confirm 1–50 new products | 1 `GET /Items` + 1 create-only `PUT /Items` batch | Only on approval |
| Archive / quarterly record | 0 | 0 |
| Operator reconciliation of one uncertain item | 1 filtered `GET /Items`; no write | Only on explicit investigation |

Selling-price approvals share the existing item-command budget: one approved
item or a batch of 1–50 items uses two Xero calls, one Items preflight and one
write. The official OpenAPI contract verified on 26 November 2026 supports
`POST /Items/{ItemID}` for a single update and `POST /Items` for an Items array,
with the reviewed amount in `SalesDetails.UnitPrice`. These actions remain within
the shared gate of 100 item-command requests per tenant per UTC day, the protected
150-call tenant reserve and at least 15 seconds between commands. Returned
allowances and `Retry-After` pauses are honoured. Scheduled jobs and page loads
never write selling prices, and paused, stale or uncertain actions are never
automatically resubmitted. The ready archive list adds zero Xero or supplier calls
and introduces no archive/delete request.

At the current 1,174 E-Order products and 250 rows/page, the complete basic
catalogue costs five supplier requests/run or 30/day. Including bounded media
repair gives up to 60/day at that catalogue size; the hard ceiling remains
20/run, or 120 scheduled requests/day at six runs. Explicit manual attempts are
additional and use the same per-run cap and existing 15-minute pause. The actual
account allowance is unverified. The existing
controller spaces starts by at least one second, times out after 20 seconds and
persists supplier `429 Retry-After` pauses. Empty or unsuccessful media checks
get a future retry date rather than an immediate retry. No new timer, automatic
backfill loop, Hub read, Xero request or OAuth scope is introduced.

The official GET Items operation returns the collection without a pagination
parameter; the batch preflight uses one GET and indexes the reviewed codes locally.
No per-item requests occur within a cost or creation batch. For 1,000 additions
or changed costs this is 20 batches / 40 Xero calls per company. There is no
automatic backfill or retry loop. One existing SKU stops the whole creation batch
before writing; create-only PUT cannot update an existing item. Replacement labels
and retail-packaging exclusions still come from the shared saved comparison. A
creation batch cannot contain both standard and R retail packaging for one stock
item; select one packaging version. Successor article codes remain distinct.

Batch creation was checked against the official [Xero OpenAPI specification](https://github.com/XeroAPI/Xero-OpenAPI/blob/master/xero_accounting.yaml)
on 2026-10-06: `PUT /Items` (`createItems`) accepts an Items array and an
idempotency key. The existing `GET /Items` operation supports the single-item
`where` filter; its complete collection is used once for a batch. Normal page
loads and comparison refreshes continue to use saved Hub data only. Successful
commands update the saved Items and refresh the comparison; uncertain outcomes
retain the saved attempt for reconciliation, without resending any member.

Xero's [published limits](https://developer.xero.com/documentation/best-practices/api-call-efficiencies/rate-limits/)
are 60 calls/minute and five concurrent calls per tenant, with 1,000 daily calls
on Starter or 5,000 on higher tiers. Actual returned allowances and retry deadlines
remain authoritative; this feature retains the lower shared item-command ceiling
and reserve described below for other sync and interactive work.

All item command paths share a maximum of 100 attributed Xero requests per tenant
per UTC day (reset at **02:00 South African time**), at least 15 seconds between
actions, and the connector's protected 150-call reserve. These are request limits,
not product counts: a batch of up to 50 products still uses two Xero requests.
The pause message gives staff only the relevant instruction: wait the displayed
number of seconds and try again, or continue after 02:00 on the displayed South
African date when the daily limit has been reached. It confirms that no products
were changed by that paused action. The `Retry-After` header matches the remaining
wait; there is no automatic resubmission. Daily-limit and short-wait reasons are
reported separately. OAuth traffic is separately recorded by the existing connector.
Provider quota and Retry-After headers remain authoritative and are retained in the
Hub ledger. Timeouts are bounded; there are no automatic write retries. Failed
reads preserve the previous review and add an error, never an empty success.

Commands are persisted before dispatch and serialised with other item creation.
The Store saves the exact submitted proposals in an attempt audit before contacting
the Hub. Every accepted submission gets new random command identifiers, separate
from the stable comparison fingerprints, so a later genuine price cycle is a new
operation. Replays of a Hub command return its recorded successful result; there
are no automatic Store retries. A timeout, malformed response, or
partial batch outcome blocks every member SKU, even under a new review ID. An
operator must reconcile the saved request against Xero before retrying; do not
blindly mark an uncertain command retryable. The Hub updates its stored item
projection only after every expected result is confirmed. A subsequent scheduled
Items sync reconciles any partial outcome. Existing jobs share the same reserve.

Non-JSON responses and lost connections are recorded as uncertain, with a clear
reconciliation message instead of raw server/parser errors. A successful write
remains reported as successful even if the subsequent audit finalisation or saved
comparison refresh fails; the operator sees a separate warning. Optional quota
headers must never break response processing: missing/malformed day allowance is
unknown, and an invalid Retry-After falls back to 60 seconds for a 429 response.

Reconciliation preserves history. Check the exact tenant, item ID, SKU and current
purchase cost against the saved command. Record the verified evidence and outcome
before closing an uncertain command as `reconciled`; this is not a successful-write
claim and does not replay it. Any later update requires a fresh operator action.
A scheduled Items sync alone does not close an uncertain command.

On 6 October 2026, the uncertain Thanda attempt for `ASS030720118` was reconciled
with one filtered Hub GET at 09:39:34 UTC. The verified cost remained R165.38;
R144.90 was not retried. The original command and fresh evidence were retained,
and a `reconciled` event was added to the Store audit.

## Verification

- `node --test test/victron-catalogue-review.test.mjs test/victron-catalogue-route.test.mjs test/victron-pricing.test.mjs test/victron-sku-family.test.mjs test/victron-catalogue-lifecycle.test.mjs test/victron-archive-review.test.mjs test/data-health-review-routes.test.mjs test/data-health-review-scope.test.mjs test/stock-review-view.test.mjs test/stock-item-review-ui.test.mjs test/victron-catalogue-navigation.test.mjs test/data-health-actions.test.mjs`
  includes the actual Store route boundary with plain-text errors, lost connections,
  audit failures, deferrals, stable selections and separate operation identifiers,
  plus 50-product creation batches for both companies, packaging conflicts,
  mixed/stale selections and incomplete creation confirmations.
- `DATABASE_URL=…/victron_review_test node test/victron-catalogue.integration.mjs`
  requires an isolated disposable PostgreSQL database; it resets only its test tables.
- `npx tsc --noEmit --incremental false` and focused ESLint.
- Companion Hub: `pytest tests/test_victron_creation.py tests/test_victron_commands.py tests/test_victron_connector.py tests/test_hub.py`
  with its isolated `xero_hub_test` database. Connector regressions use the real
  authenticated route, connector and database, mocking only upstream HTTP.
