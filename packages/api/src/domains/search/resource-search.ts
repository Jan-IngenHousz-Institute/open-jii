import type { ContractRouterClient } from "@orpc/contract";

import type { contract } from "../../contract.ts";
import { listTerm, resolveListScope } from "../../shared/listing.ts";

type Client = ContractRouterClient<typeof contract>;
type Search = Client["search"]["globalSearch"];

function listQuery<T extends Parameters<typeof resolveListScope>[0] & { search?: string }>(
  input: T,
) {
  const { search, filter, ...fields } = input;
  return {
    ...fields,
    ...(filter ? { scope: resolveListScope(input) } : {}),
    query: listTerm(search),
  };
}

/** Keep list procedure names and inputs as cache keys. Only the unwrapped list goes into the cache. */
export function resourceLists(call: Search): {
  experiments: Pick<Client["experiments"], "listExperiments">;
  protocols: Pick<Client["protocols"], "listProtocols">;
  macros: Pick<Client["macros"], "listMacros">;
  workbooks: Pick<Client["workbooks"], "listWorkbooks">;
  organizations: Pick<Client["organizations"], "listOrganizations">;
  iot: Pick<Client["iot"], "listIotDevices">;
} {
  return {
    experiments: {
      async listExperiments(input, options) {
        const result = await call({ ...listQuery(input), view: "experiment" }, options);
        if ("data" in result && result.view === "experiment") return result.data;
        throw new Error("Unexpected resource search response");
      },
    },
    protocols: {
      async listProtocols(input, options) {
        const result = await call({ ...listQuery(input), view: "protocol" }, options);
        if ("data" in result && result.view === "protocol") return result.data;
        throw new Error("Unexpected resource search response");
      },
    },
    macros: {
      async listMacros(input, options) {
        const result = await call({ ...listQuery(input), view: "macro" }, options);
        if ("data" in result && result.view === "macro") return result.data;
        throw new Error("Unexpected resource search response");
      },
    },
    workbooks: {
      async listWorkbooks(input, options) {
        const result = await call({ ...listQuery(input), view: "workbook" }, options);
        if ("data" in result && result.view === "workbook") return result.data;
        throw new Error("Unexpected resource search response");
      },
    },
    organizations: {
      async listOrganizations(input, options) {
        const result = await call({ ...listQuery(input), view: "organization" }, options);
        if ("data" in result && result.view === "organization") return result.data;
        throw new Error("Unexpected resource search response");
      },
    },
    iot: {
      async listIotDevices(input, options) {
        const result = await call({ ...listQuery(input), view: "device" }, options);
        if ("data" in result && result.view === "device") return result.data;
        throw new Error("Unexpected resource search response");
      },
    },
  };
}
