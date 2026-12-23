type StoreChange = { supplier: string; store: string; syncedAt: string | null };
type XeroChange = { current: string; proposed: string };
export type VictronTextChanges = {
  storeNameChange?: StoreChange | null;
  storeDescriptionChange?: StoreChange | null;
  xeroSalesDescription?: XeroChange | null;
  xeroPurchaseDescription?: XeroChange | null;
};
type TextRow = VictronTextChanges & {
  sku: string;
  name: string;
  fingerprint: string;
  replaces: string[];
  replacedBy: string[];
  reason?: string | null;
};

export function VictronTextComparison({ rows, store }: { rows: TextRow[]; store: boolean }) {
  if (!rows.length) return <p className="rounded border bg-white p-4 text-sm">No matching text differences in the saved comparison.</p>;
  return <div className="overflow-x-auto rounded border bg-white">
    <table className="inventory-table w-full min-w-[650px] table-fixed text-left text-sm">
      <thead><tr className="border-b">
        <th scope="col" className="w-32 p-3">SKU</th>
        <th scope="col" className="w-40 p-3">Field</th>
        <th scope="col" className="p-3">{store ? 'E-Order' : 'Current Xero description'}</th>
        <th scope="col" className="p-3">{store ? 'Store' : 'Proposed Xero description'}</th>
      </tr></thead>
      {rows.map(row => {
        const fields = store
          ? [
            { label: 'Product name', change: row.storeNameChange },
            { label: 'Description', change: row.storeDescriptionChange },
          ].flatMap(({ label, change }) => change ? [{
            label, left: change.supplier, right: change.store, syncedAt: change.syncedAt,
          }] : [])
          : [
            { label: 'Sales description', change: row.xeroSalesDescription },
            { label: 'Purchase description', change: row.xeroPurchaseDescription },
          ].flatMap(({ label, change }) => change ? [{
            label, left: change.current, right: change.proposed, syncedAt: null,
          }] : []);
        return <tbody key={row.fingerprint}>
          {fields.map((field, index) => <tr key={field.label} className="border-b align-top">
            {index === 0 && <th scope="rowgroup" rowSpan={fields.length} className="p-3">
              <span className="break-words">{row.sku}</span>
              {row.replaces.length > 0 && <p className="break-words text-xs font-normal">Replaces {row.replaces.join(', ')}</p>}
              {row.replacedBy.length > 0 && <p className="break-words text-xs font-normal">Replaced by {row.replacedBy.join(', ')}</p>}
            </th>}
            <th scope="row" className="p-3 font-medium max-lg:bg-zinc-50">
              {field.label}
              {field.syncedAt && <p className="mt-1 text-xs font-normal text-zinc-600">Synced {new Date(field.syncedAt).toLocaleDateString('en-ZA', { timeZone: 'Africa/Johannesburg' })}</p>}
            </th>
            <td data-label={store ? 'E-Order' : 'Current Xero description'} className="inventory-wide whitespace-pre-line break-words p-3">{field.left}</td>
            <td data-label={store ? 'Store' : 'Proposed Xero description'} className="inventory-wide whitespace-pre-line break-words p-3">
              {field.syncedAt && <span className="block text-xs font-medium text-zinc-600">Previous Store text</span>}
              {field.right}
            </td>
          </tr>)}
          {row.reason && <tr className="border-b align-top">
            <th scope="row" className="break-words p-3">{row.sku}</th>
            <td colSpan={3} className="p-3 text-amber-800">{row.reason}</td>
          </tr>}
        </tbody>;
      })}
    </table>
  </div>;
}
