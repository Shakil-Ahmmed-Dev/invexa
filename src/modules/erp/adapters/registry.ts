import { AppError, ProblemCode } from "@/server/errors";
import type {
  ErpAdapterDescriptorShape,
  ErpPreviewRequestInput,
  ErpPreviewResponseShape,
} from "../schemas";
import { grahokAdapter } from "./grahok";
import { pustidharaAdapter } from "./pustidhara";
import type { ErpAdapter } from "./types";

const REGISTERED_ADAPTERS: readonly ErpAdapter[] = [
  grahokAdapter,
  pustidharaAdapter,
];

const ADAPTER_INDEX = new Map<string, ErpAdapter>();
for (const adapter of REGISTERED_ADAPTERS) {
  ADAPTER_INDEX.set(adapter.descriptor.erpKey.toLowerCase(), adapter);
  for (const alias of adapter.descriptor.aliases) {
    ADAPTER_INDEX.set(alias.toLowerCase(), adapter);
  }
}

export function listErpAdapters(): ErpAdapterDescriptorShape[] {
  return REGISTERED_ADAPTERS.map((adapter) => adapter.descriptor);
}

export function getErpAdapter(erpKey: string): ErpAdapter | null {
  return ADAPTER_INDEX.get(erpKey.trim().toLowerCase()) ?? null;
}

export function requireErpAdapter(erpKey: string): ErpAdapter {
  const adapter = getErpAdapter(erpKey);
  if (!adapter) {
    throw new AppError(
      404,
      ProblemCode.ERP_ADAPTER_NOT_FOUND,
      "ERP adapter not found",
      `No ERP adapter is registered for key "${erpKey}".`,
    );
  }
  return adapter;
}

export function previewErpPayload(
  erpKey: string,
  input: ErpPreviewRequestInput,
): ErpPreviewResponseShape {
  const adapter = requireErpAdapter(erpKey);
  if (input.kind === "product") {
    const result = adapter.normalizeProduct(input.payload, {
      currency: input.currency,
    });
    return {
      erpKey: adapter.descriptor.erpKey,
      kind: "product",
      valid: result.valid,
      normalized: result.normalized,
      issues: result.issues,
    };
  }

  const result = adapter.normalizeOrder(input.payload);
  return {
    erpKey: adapter.descriptor.erpKey,
    kind: "order",
    valid: result.valid,
    normalized: result.normalized,
    issues: result.issues,
  };
}
