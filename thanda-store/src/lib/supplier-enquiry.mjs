const singleLine = value => String(value ?? '').replace(/\s+/g, ' ').trim();

/** Prepare text locally. Catalogue absence is a question, never an end-of-life decision. */
export function buildSupplierEnquiry({ supplier, items = [] }) {
  const label = singleLine(supplier) || 'Supplier';
  const seen = new Set();
  const products = items.filter(item => {
    const sku = singleLine(item.sku).toUpperCase();
    if (!sku || seen.has(sku)) return false;
    seen.add(sku);
    return true;
  }).map(item => {
    const sku = singleLine(item.sku);
    const name = singleLine(item.name);
    const replacement = singleLine(item.replacedBy);
    const predecessor = singleLine(item.replaces);
    return `- ${sku}${name ? ` — ${name}` : ''}${replacement ? `\n  Our records show ${replacement} as its replacement. Please confirm this link.` : ''}${predecessor ? `\n  Our records show it replaces ${predecessor}. Please confirm this link.` : ''}`;
  });
  return [
    `Subject: Product status and South African availability — ${label}`,
    '',
    `Hello ${label} team,`,
    '',
    'We could not find the following products in your latest supplier catalogue:',
    '',
    ...products,
    '',
    'For each product, please confirm:',
    '1. Is it temporarily unavailable, discontinued, or now listed under a different SKU?',
    '2. What is the current SKU? If there is a replacement, please give its SKU and product name, and confirm whether it directly replaces the old product or is a different alternative.',
    '3. Is the original or replacement product available from your South African warehouse?',
    '4. If it is not currently available, is more stock expected, and when?',
    '',
    'This will help us keep our product listings and stock planning correct.',
    '',
    'Thank you,',
    'Thanda Solar',
  ].join('\n');
}
