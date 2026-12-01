export type SupplierEnquiryItem = {
  sku: string;
  name?: string | null;
  replaces?: string | null;
  replacedBy?: string | null;
};
export function buildSupplierEnquiry(options: { supplier: string; items?: SupplierEnquiryItem[] }): string;
