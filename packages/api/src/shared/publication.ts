import type { AnyProcedureContract } from "@orpc/contract";

export function isPublished(procedure: AnyProcedureContract) {
  const meta = procedure["~orpc"].meta;
  return !("published" in meta && meta.published === false);
}
