import type { ContractRouterClient } from "@orpc/contract";

import type { contract } from "../../contract.ts";

type Client = ContractRouterClient<typeof contract>;
type Search = Client["search"]["globalSearch"];
type Request = Extract<Parameters<Search>[0], { view: string }>;
type Reply = Awaited<ReturnType<Search>>;

export function listTerm(search?: string) {
  const term = search?.trim();
  return term === "" ? undefined : term;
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
  function list<V extends Request["view"]>(view: V) {
    type Input = Omit<Extract<Request, { view: V }>, "query" | "view"> & { search?: string };
    return async ({ search, ...filters }: Input, options?: Parameters<Search>[1]) => {
      const result = await call({ ...filters, view, query: listTerm(search) } as Request, options);
      if (!("view" in result) || result.view !== view || !("data" in result)) {
        throw new Error("Unexpected resource search response");
      }
      return result.data as Extract<Reply, { view: V }>["data"];
    };
  }
  return {
    experiments: { listExperiments: list("experiment") },
    protocols: { listProtocols: list("protocol") },
    macros: { listMacros: list("macro") },
    workbooks: { listWorkbooks: list("workbook") },
    organizations: { listOrganizations: list("organization") },
    iot: { listIotDevices: list("device") },
  };
}
