# Renogy catalogue membership

The scheduled Renogy sync records whether each saved Renogy article appears in
the latest complete supplier warehouse export. This uses the export already
downloaded by the stock job; it adds no supplier or Xero requests.

`details.cataloguePresent` is a boolean and `details.catalogueObservedAt` is the
export-download time. The export must contain the expected columns and at least
one valid, unique article code. Failed downloads, empty exports, malformed CSV,
duplicate article codes and local test CSV files do not replace the last valid
membership evidence.

`details.catalogueAbsentSince` identifies a continuous absence. The first
complete export without the article sets it; later absent exports keep it.
Reappearance clears it. Existing rows without this field use their saved
observation as the initial episode until the next export or recorded reply.

Membership is recorded in one atomic database update before individual product
searches and detail updates. A successful export still establishes membership
when a later product-detail request fails. Listed products without a successful
detail refresh keep their last stock observation and remain stock-data issues.

An absent article needs a lifecycle decision. Absence does not prove that its
physical stock is zero or that the manufacturer discontinued it. Existing stock
quantities, their observation times, hidden state and editorial metadata are
retained. Data health separates these articles from stock-update faults and
links to product management. Confirmed replacement relationships still come
from `renogy_sku_successions`; similar names and generation numbers do not
establish a replacement. Data health lists absent article codes and any
recorded replacements. Its **Draft enquiry** speech-bubble action opens editable
text asking Renogy to confirm the status, current/replacement code, ZA stock
and expected restock date. **Copy text** copies the draft for the operator to
send; the Store does not send messages. Clipboard failures leave the text
available for manual copying. These supplier confirmations are separate from
stock-import failures and are named explicitly in the page summary.

Unresolved products appear first and have an individual enquiry action.
**Record the replacement** opens `/admin/products?renogySku=<SKU>#renogy-sku-successions`
with the previous SKU filled in, using the existing canonical replacement
workflow. A recorded relationship remains a decision even when supplier stock
updates are late; current replacement availability is shown separately and is
not inferred from the link.

When Renogy confirms there is no replacement, use **Record supplier reply**:

- **Temporarily unavailable** keeps the reply out of pending decisions for
  90 days, then brings it back for review.
- **Discontinued** records the confirmed supplier status for this absence.
- Both require a note or supplier-message reference and support **Undo recorded reply**.

Replies are stored in `details.supplierCatalogueReview` with the absence episode,
decision, note, administrator and recorded time. A temporary reply also has its
fixed 90-day review deadline. POST/DELETE at
`/api/admin/data-health/supplier-review` require a real administrator, matching
origin and current absence episode. The transaction locks the same product row
as catalogue membership updates; a stale page cannot apply a reply after the
article reappears or begins a different absence. Invalid, expired or mismatched
reply evidence cannot silently clear a pending task. The existing supplier
upsert merges only incoming supplier fields, preserving a concurrently recorded
reply. No new database table or background timer is required.

Recording a reply updates saved Data health immediately. Returning from the
replacement editor also rechecks local status. These actions do not change
stock, hide a product, archive Xero items, send an enquiry, or request supplier
or Xero data.

The API budget is unchanged: one identity request, three shared export/download
requests, and the existing SKU search/detail requests (`4 + 2N`, before any
existing image-signing or authentication recovery requests). No Xero writes,
extra timer or provider probes are introduced.

Verification:

```bash
cd thanda-store
node --test test/renogy-catalogue-lifecycle.test.mjs test/renogy-stock.test.mjs
node --test test/supplier-catalogue-review.test.mjs test/supplier-catalogue-decision.test.mjs
RUN_SUPPLIER_REVIEW_DB_TESTS=1 DATABASE_URL=<local-disposable-database> node test/supplier-catalogue-review.integration.mjs
RUN_RENOGY_STOCK_DB_TESTS=1 DATABASE_URL=<local-disposable-database> node test/renogy-stock-sync.integration.mjs
```

The integration check uses a fake Renogy server and an isolated PostgreSQL
schema. It checks request counts, present/absent membership, retained stock and
editorial fields, invalid-export preservation, and the local-CSV boundary.
