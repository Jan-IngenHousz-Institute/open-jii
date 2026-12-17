import type { RouterContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { OpenAPILinkCodec } from "@orpc/openapi/standard";

import { contract } from "@repo/api/contract";

import { contractOperations } from "../../common/modules/mcp/services/catalogue/contract-operations";
import { assessRead } from "../../common/modules/mcp/services/catalogue/operation-catalogue";
import { project } from "./catalogue.fixture";

// Test runner only. Neither excluded routes nor reasons belong on an MCP response.
export function readCoverage(
  bindings: ReadonlyMap<string, boolean>,
  router: RouterContract = contract,
) {
  const codec = new OpenAPILinkCodec<Record<string, never>>(router);
  return contractOperations(router)
    .map((entry) => {
      const { name, procedure } = entry;
      const route = getOpenAPIMeta(procedure);
      const method = route?.method ?? "unknown";
      const candidate = assessRead(entry, codec, project, router);
      const row = { name, method, path: route?.path };
      if (typeof candidate === "string") {
        const meta: unknown = procedure["~orpc"].meta;
        const disclosure =
          meta && typeof meta === "object" && "excludedFromBasicReads" in meta
            ? meta.excludedFromBasicReads
            : undefined;
        const reason =
          candidate === "Excluded from basic reads" && typeof disclosure === "string"
            ? `${candidate} (${disclosure})`
            : candidate;
        return {
          ...row,
          decision: candidate === "Non-GET operation" ? "non-read" : "excluded",
          reason,
        };
      }
      if ("run" in candidate)
        return { ...row, decision: "bounded", reason: "Projected measurement read" };
      const bound = bindings.get(candidate.template);
      if (!bound)
        return {
          ...row,
          decision: "excluded",
          reason: bound === undefined ? "No native handler" : "Incompatible native binding",
        };
      return {
        ...row,
        decision: "http",
        reason: route?.deprecated
          ? "Deprecated collection alias"
          : route?.outputStructure === "detailed"
            ? "Response body only"
            : procedure === contract.search.globalSearch
              ? "Search without device collection"
              : "Authenticated native read",
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
