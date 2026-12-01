export type SupplierCatalogueReview = {
  decision: 'temporary' | 'discontinued';
  note: string;
  reviewedAt: string;
  reviewedBy: string;
  reviewUntil?: string;
  episode: string;
};
type Product = { supplier?: string; details?: Record<string, unknown> | null };
type Identity = { sku: string; expectedEpisode: string; supplier?: string };
export const SUPPLIER_REVIEW_DAYS: number;
export class SupplierCatalogueReviewError extends Error { status: number; constructor(message: string, status?: number); }
export function catalogueReviewEpisode(product: Product): string | null;
export function activeSupplierCatalogueReview(product: Product, now?: Date | number | string): SupplierCatalogueReview | null;
export function saveSupplierCatalogueReview(pool: unknown, input: Identity & {
  decision: 'temporary' | 'discontinued'; note: string; reviewedBy: string;
}, options?: { now?: Date | number | string }): Promise<{ sku: string; review: SupplierCatalogueReview }>;
export function removeSupplierCatalogueReview(pool: unknown, input: Identity, options?: {
  now?: Date | number | string;
}): Promise<{ sku: string; review: null }>;
