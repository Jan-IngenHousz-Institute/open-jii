import type { AnyProcedureContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";

export function isPublished(procedure: AnyProcedureContract) {
  const meta = procedure["~orpc"].meta;
  return !("published" in meta && meta.published === false);
}

export function isQuery(procedure: AnyProcedureContract) {
  const { meta } = procedure["~orpc"];
  return getOpenAPIMeta(procedure)?.method === "GET" || ("query" in meta && meta.query === true);
}

export function isDelegable(procedure: AnyProcedureContract) {
  return isPublished(procedure) && !("nonDelegable" in procedure["~orpc"].meta);
}
