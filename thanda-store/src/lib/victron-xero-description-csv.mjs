import { parse } from 'csv-parse/sync';

export const MAX_XERO_ITEMS_CSV_BYTES = 8 * 1024 * 1024;
const MAX_ITEMS = 6000;
const xeroColumns = [
  'ItemCode', 'ItemName', 'PurchasesDescription', 'PurchasesUnitPrice', 'PurchasesAccount', 'PurchasesTaxRate',
  'SalesDescription', 'SalesUnitPrice', 'SalesAccount', 'SalesTaxRate', 'InventoryAssetAccount', 'CostOfGoodsSoldAccount',
];
const descriptionColumns = [
  ['SalesDescription', 'xeroSalesDescription', 'salesDescription'],
  ['PurchasesDescription', 'xeroPurchaseDescription', 'purchaseDescription'],
];
const literalEvidenceColumns = [
  ['ItemName', 'name'], ['PurchasesAccount', 'purchaseAccount'], ['SalesAccount', 'salesAccount'],
  ['InventoryAssetAccount', 'inventoryAccount'], ['CostOfGoodsSoldAccount', 'cogsAccount'],
];
const priceEvidenceColumns = [
  ['PurchasesUnitPrice', 'purchasePrice'], ['SalesUnitPrice', 'salesPrice'],
];

/** @typedef {{current: string | null, proposed: string}} DescriptionChange */
/** @typedef {{name: string | null, purchaseDescription: string | null, salesDescription: string | null, purchasePrice: string | number | null, salesPrice: string | number | null, purchaseAccount: string | null, salesAccount: string | null, inventoryAccount: string | null, cogsAccount: string | null}} CsvEvidence */
/** @typedef {{sku: string, xeroSalesDescription?: DescriptionChange | null, xeroPurchaseDescription?: DescriptionChange | null, xeroCsvEvidence: CsvEvidence}} DescriptionReviewRow */

const decimal = value => {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(String(value).trim());
  if (!match) return null;
  const whole = match[2].replace(/^0+(?=\d)/, '');
  const fraction = match[3]?.replace(/0+$/, '');
  const sign = match[1] === '-' && (whole !== '0' || fraction) ? '-' : '';
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}`;
};

/**
 * Keep the export's columns and original cell values. Only include rows that
 * need changes, and skip a whole row when its saved evidence differs.
 * @param {string} csv
 * @param {DescriptionReviewRow[]} reviews
 */
export function prepareVictronDescriptionCsv(csv, reviews) {
  let records;
  try {
    if (csv.includes('\0')) throw new Error('Invalid CSV text');
    records = parse(csv, { bom: true, skip_empty_lines: true, to: MAX_ITEMS + 2 });
  } catch {
    throw new Error('Upload an unedited UTF-8 Items CSV exported from Xero.');
  }

  const [columns, ...items] = records;
  // Xero templates use both spellings. Match them as one field while
  // retaining the uploaded header exactly in the resulting import.
  const matchingColumns = columns?.map(column => column === 'CostofGoodsSoldAccount' ? 'CostOfGoodsSoldAccount' : column);
  if (!matchingColumns || new Set(matchingColumns).size !== matchingColumns.length || !xeroColumns.every(column => matchingColumns.includes(column))) {
    throw new Error('Use the full Xero Items export with its original columns, including price, account and tax fields.');
  }
  if (items.length > MAX_ITEMS) throw new Error('Xero accepts up to 6,000 items per import. Export a smaller selection.');

  const codeColumn = columns.indexOf('ItemCode');
  const codes = new Set();
  const reviewsBySku = new Map(reviews.map(review => [review.sku, review]));
  const output = [];
  const staleSkus = [];
  const descriptions = descriptionColumns.map(([column, field, savedField]) => ({ position: columns.indexOf(column), field, savedField }));
  const literals = literalEvidenceColumns.map(([column, field]) => ({ position: matchingColumns.indexOf(column), field }));
  const prices = priceEvidenceColumns.map(([column, field]) => ({ position: columns.indexOf(column), field }));

  for (const item of items) {
    const code = item[codeColumn];
    if (!code.trim() || codes.has(code)) throw new Error('The Xero export contains a missing or duplicate item code.');
    codes.add(code);
    const review = reviewsBySku.get(code);
    if (!review) continue;

    const evidence = review.xeroCsvEvidence;
    const changes = descriptions.map(({ position, field, savedField }) => ({ position, change: review[field], saved: evidence?.[savedField] }));
    const pending = changes.filter(({ position, change }) => change && item[position] !== change.proposed);
    if (!pending.length) continue;
    // Xero imports the whole row, including whichever description already matches.
    const stale = changes.some(({ position, change, saved }) => {
      if (saved !== null && typeof saved !== 'string') return true;
      const current = item[position];
      return current !== (saved ?? '') && current !== change?.proposed;
    }) || literals.some(({ position, field }) => {
      const expected = evidence?.[field];
      return item[position] !== (expected === null ? '' : expected);
    }) || prices.some(({ position, field }) => {
      const expected = evidence?.[field];
      if (expected === null) return item[position] !== '';
      const saved = decimal(expected);
      return saved === null || decimal(item[position]) !== saved;
    });
    if (stale) {
      staleSkus.push(code);
      continue;
    }
    for (const { position, change } of pending) item[position] = change.proposed;
    output.push(item);
  }

  const encode = record => record.map(value => `"${value.replaceAll('"', '""')}"`).join(',');
  const bom = csv.startsWith('\uFEFF') ? '\uFEFF' : '';
  return {
    csv: output.length ? `${bom}${[columns, ...output].map(encode).join('\r\n')}\r\n` : '',
    updated: output.length,
    staleSkus,
    missing: reviews.filter(review => !codes.has(review.sku)).length,
  };
}
