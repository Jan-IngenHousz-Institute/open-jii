import type { z } from "zod";

import type { zSearchInput } from "./search.contract.ts";

type ListView = Exclude<z.input<typeof zSearchInput>["view"], "global" | undefined>;

const views = new Map<string, ListView>([
  ["experiments.listExperiments", "experiment"],
  ["protocols.listProtocols", "protocol"],
  ["macros.listMacros", "macro"],
  ["workbooks.listWorkbooks", "workbook"],
  ["organizations.listOrganizations", "organization"],
  ["iot.listIotDevices", "device"],
]);

interface LinkRequest {
  path: readonly string[];
  input: unknown;
}

/**
 * Keep the typed list procedures and their cache keys for both browsing and
 * searching. Route a nonblank term before the link encodes filters and sorts.
 * Forward the complete request so cookies, context and cancellation survive.
 */
export async function resourceSearch<T extends LinkRequest>(
  request: T & { next: (options?: T) => Promise<unknown> },
) {
  const { input, path, next } = request;
  if (!input || typeof input !== "object" || !("search" in input)) return next();
  const view = views.get(path.join("."));
  const { search, ...filters } = input;
  if (!view || typeof search !== "string" || !search.trim()) return next();

  const response = await next({
    ...request,
    path: ["search", "globalSearch"],
    input: { ...filters, view, query: search.trim() },
  });
  if (
    !response ||
    typeof response !== "object" ||
    !("view" in response) ||
    response.view !== view ||
    !("data" in response)
  ) {
    throw new Error("Unexpected resource search response");
  }
  return response.data;
}
