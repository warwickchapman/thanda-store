const US_VOLTAGE = /\b120\s*V(?:\s*AC)?\b(?!\s*DC\b)/i;
const ZA_VOLTAGE = /\b(?:220|230|240)\s*V(?:\s*AC)?\b(?!\s*DC\b)/i;

export function isVictron120VOnly(product) {
  const text = typeof product === 'string' ? product : [
    product?.description, product?.name, product?.product_data?.name,
    product?.category, product?.subcategory, product?.details?.subcategory,
  ].filter(value => typeof value === 'string').join(' | ');
  return US_VOLTAGE.test(text) && !ZA_VOLTAGE.test(text);
}

export function victron120VDescription(description) {
  const rest = description.trim()
    .replace(/^Victron(?:\s+Energy)?\b\s*/i, '')
    .replace(/^(?:\*120V\*|120\s*V(?:\s*AC)?)(?:\s+|$)/i, '');
  return ['Victron *120V*', rest].filter(Boolean).join(' ');
}
