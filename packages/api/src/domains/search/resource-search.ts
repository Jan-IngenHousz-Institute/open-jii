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

function listQuery<T extends { search?: string }>(input: T | undefined) {
  const { search, ...fields } = input ?? {};
  return { ...fields, query: listTerm(search) };
}

/** These local names preserve offline cache keys. All six views use the same search procedure. */
export function resourceLists(call: Search): {
  experiments: { listExperiments: ListClient<"experiment"> };
  protocols: { listProtocols: ListClient<"protocol"> };
  macros: { listMacros: ListClient<"macro"> };
  workbooks: { listWorkbooks: ListClient<"workbook"> };
  organizations: { listOrganizations: ListClient<"organization"> };
  iot: { listIotDevices: ListClient<"device"> };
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
