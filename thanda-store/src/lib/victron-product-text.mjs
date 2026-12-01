const brandPrefix = /^(?:Victron(?:\s+|$))+/i;

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function spellOutComparisons(value) {
  return value.replace(/[ \t]*([<>])[ \t]*/g, (_, sign) => sign === '<' ? ' before ' : ' after ').trim();
}

export function victronSupplierName(product) {
  return text(product.description) || text(product.product_data?.name);
}

function withVictronPrefix(value) {
  return ['Victron', text(value).replace(brandPrefix, '')].filter(Boolean).join(' ');
}

export function victronXeroCreationText(value) {
  return withVictronPrefix(spellOutComparisons(text(value)));
}

export function comparableVictronText(value, { voltageLabel = false } = {}) {
  const unbranded = text(value).replace(brandPrefix, '');
  return spellOutComparisons(voltageLabel ? unbranded.replace(/^\*120V\*(?:\s+|$)/i, '') : unbranded)
    .replace(/\s+/g, ' ');
}

function compareStoreField(supplier, current, lastChange) {
  const comparable = value => comparableVictronText(value, { voltageLabel: true });
  const stored = comparable(current);
  const observed = comparable(supplier);
  if (stored && observed && observed !== stored) {
    return { supplier: text(supplier), store: text(current), syncedAt: null };
  }
  if (stored && stored === comparable(lastChange?.current)
    && comparable(lastChange.previous) && comparable(lastChange.previous) !== stored
    && Number.isFinite(Date.parse(lastChange.observedAt))) {
    return { supplier: text(lastChange.current), store: text(lastChange.previous), syncedAt: lastChange.observedAt };
  }
  return null;
}

export function compareStoreVictronText(product, listing) {
  const supplierName = victronSupplierName(product);
  const sku = listing.sku.toUpperCase();
  const storeName = text(listing.name).toUpperCase() === sku ? '' : listing.name;
  return {
    storeNameChange: compareStoreField(supplierName.toUpperCase() === sku ? '' : supplierName, storeName, listing.details?.victronNameChange),
    storeDescriptionChange: compareStoreField(product.product_data?.description, listing.details?.description, listing.details?.victronDescriptionChange),
  };
}

export function existingVictronXeroText(item) {
  const warnings = [];
  function change(current, active, label) {
    if (active !== true || !text(current) || brandPrefix.test(current.trimStart())) return null;
    const proposed = `Victron ${current.trimStart()}`;
    if (proposed.length > 4000) {
      warnings.push(`The ${label} would exceed Xero's 4,000-character limit. Shorten it in Xero before adding the prefix.`);
      return null;
    }
    return { current, proposed };
  }
  return {
    xeroSalesDescription: change(item.Description, item.IsSold, 'sales description'),
    xeroPurchaseDescription: change(item.PurchaseDescription, item.IsPurchased, 'purchase description'),
    // Xero's export has no organisation ID. Check the other exported values
    // against the selected company's saved item before preparing an update.
    xeroCsvEvidence: {
      name: item.Name ?? null,
      salesDescription: item.Description ?? null,
      purchaseDescription: item.PurchaseDescription ?? null,
      purchasePrice: item.PurchaseDetails?.UnitPrice ?? null,
      salesPrice: item.SalesDetails?.UnitPrice ?? null,
      purchaseAccount: item.IsTrackedAsInventory ? null : item.PurchaseDetails?.AccountCode ?? null,
      salesAccount: item.SalesDetails?.AccountCode ?? null,
      inventoryAccount: item.InventoryAssetAccountCode ?? null,
      cogsAccount: item.PurchaseDetails?.COGSAccountCode ?? null,
    },
    reason: warnings.join(' ') || null,
  };
}
