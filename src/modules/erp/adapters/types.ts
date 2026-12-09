import type {
  ErpAdapterDescriptorShape,
  ErpOrderAction,
  ErpValidationIssueShape,
  NormalizedErpOrderShape,
  NormalizedErpProductShape,
} from "../schemas";

export interface NormalizationResult<T> {
  valid: boolean;
  normalized: T | null;
  issues: ErpValidationIssueShape[];
}

export interface ErpAdapter {
  readonly descriptor: ErpAdapterDescriptorShape;
  mapOrderStatus(status: string): ErpOrderAction | null;
  normalizeProduct(
    raw: unknown,
    options?: { currency?: string },
  ): NormalizationResult<NormalizedErpProductShape>;
  normalizeOrder(raw: unknown): NormalizationResult<NormalizedErpOrderShape>;
}
