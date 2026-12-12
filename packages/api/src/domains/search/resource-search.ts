import type { ContractProcedureClient, ContractRouterClient, Schema } from "@orpc/contract";

import type { contract } from "../../contract.ts";
import { listTerm } from "../../shared/listing.ts";

type Search = ContractRouterClient<typeof contract>["search"]["globalSearch"];
type Request = Extract<Parameters<Search>[0], { view: string }>;
export type ListView = Request["view"];
type Reply = Awaited<ReturnType<Search>>;
type ListInput<V extends ListView> = Omit<Extract<Request, { view: V }>, "query" | "view"> & {
  search?: string;
};
type ListOutput<V extends ListView> = Extract<Reply, { view: V }>["data"];
type ListClient<V extends ListView> = ContractProcedureClient<
  Record<never, never>,
  Schema<ListInput<V>, unknown>,
  Schema<unknown, ListOutput<V>>,
  Record<never, never>
>;

/** These local names preserve offline cache keys. All six views use the same search procedure. */
export function resourceLists(call: Search) {
  function list<V extends ListView>(view: V): ListClient<V> {
    return async (...[input, options]) => {
      const { search, ...filters } = input ?? {};
      const result = await call({ ...filters, view, query: listTerm(search) } as Request, options);
      if (!("view" in result) || result.view !== view || !("data" in result)) {
        throw new Error("Unexpected resource search response");
      }
      return result.data as ListOutput<V>;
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
