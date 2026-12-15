import { z } from "zod";

import { contract } from "@repo/api/contract";

import {
  ENROLLED_OPERATIONS,
  MAX_OPERATION_MATCHES,
  MAX_OPERATION_REQUEST_BYTES,
  enrol,
  enrolledOperation,
  findOperations,
} from "./operation-catalogue";
import type { Operation } from "./operation-catalogue";

const FIRST_READS = [
  "protocols.listProtocols",
  "protocols.listCompatibleMacros",
  "macros.listMacros",
  "macros.listCompatibleProtocols",
  "workbooks.listWorkbooks",
  "workbooks.listWorkbookVersions",
  "workbooks.getWorkbookVersion",
];

describe("operation catalogue", () => {
  it("keeps all seven enrolled reads and their GET targets", () => {
    expect(ENROLLED_OPERATIONS.map(({ name }) => name)).toEqual(FIRST_READS);
    for (const { name, unwrapResult } of ENROLLED_OPERATIONS) {
      const [domain, procedure] = unwrapResult ? ["search", "globalSearch"] : name.split(".");
      const routes = contract[domain as keyof typeof contract] as Record<
        string,
        { "~orpc": { route: { method?: string } } }
      >;
      expect(routes[procedure]["~orpc"].route.method, name).toBe("GET");
    }
  });

  it.each([
    ["protocols.listProtocols", "protocol"],
    ["macros.listMacros", "macro"],
    ["workbooks.listWorkbooks", "workbook"],
  ])("keeps the input and answer of %s through its fixed view", async (name, view) => {
    const operation = enrolledOperation(name);
    const input = z.fromJSONSchema(operation.inputSchema);
    expect(input.safeParse({ filter: "my", search: "leaf", page: 1 }).success).toBe(true);
    await expect(operation.requestPath({ filter: "unknown" })).rejects.toThrow(/filter/);

    const url = new URL(
      await operation.requestPath({ filter: "my", view: "global", query: "discarded" }),
      "http://localhost",
    );
    expect(url.pathname).toBe("/api/v1/search");
    expect(Object.fromEntries(url.searchParams)).toEqual({ view, scope: "related" });

    const explicit = await operation.requestPath({ filter: "my", scope: "all" });
    expect(new URL(explicit, url).searchParams.get("scope")).toBe("all");

    const rows: unknown[] = [];
    const page = { items: rows, page: 1, totalCount: 0 };
    expect(operation.unwrapResult?.({ view, data: rows })).toBe(rows);
    expect(operation.unwrapResult?.({ view, data: page })).toBe(page);
    expect(() => operation.unwrapResult?.({ results: [] })).toThrow(/expected list/);
    expect(() => operation.unwrapResult?.({ view: "global", data: rows })).toThrow(/expected list/);
  });

  it.each(["missingProcedure", "toString"])("refuses to enrol protocols.%s", (key) => {
    // @ts-expect-error A stale runtime contract can lack a procedure known to TypeScript.
    expect(() => enrol("protocols", key, "Invalid read.")).toThrow(
      `protocols.${key} is not a contract procedure.`,
    );
  });

  it("refuses to enrol a route that changes data", () => {
    expect(() => enrol("protocols", "deleteProtocol", "Delete a protocol.")).toThrow(/GET/);
    expect(() => enrol("macros", "createMacro", "Create a macro.")).toThrow(/GET/);
    expect(() => enrol("experiments", "updateFlow", "Replace a flow.")).toThrow(/GET/);
    expect(() => enrol("workbooks", "updateWorkbook", "Change a workbook.")).toThrow(/GET/);
  });

  it("neither finds nor runs a read that is not enrolled", async () => {
    for (const name of [
      "protocols.getProtocol",
      "experiments.getExperiment",
      "iot.getIotDevice",
      "protocols.deleteProtocol",
    ]) {
      expect(findOperations(name).map((match) => match.name)).not.toContain(name);
      expect(() => enrolledOperation(name)).toThrow(/not a read this tool can run/);
    }
    expect(findOperations("delete")).toEqual([]);
    await expect(
      enrolledOperation("protocols.listProtocols").requestPath({ page: 0 }),
    ).rejects.toThrow(/page/);
  });

  it("returns an exact name alone and ranks word matches", () => {
    expect(findOperations("macros.listMacros").map(({ name }) => name)).toEqual([
      "macros.listMacros",
    ]);
    expect(findOperations("which macros are compatible with this protocol")[0].name).toBe(
      "protocols.listCompatibleMacros",
    );
    expect(findOperations("workbook version").map(({ name }) => name)).toEqual(
      expect.arrayContaining(["workbooks.listWorkbookVersions", "workbooks.getWorkbookVersion"]),
    );
  });

  it(`returns at most ${MAX_OPERATION_MATCHES} matches`, () => {
    const many: Operation[] = Array.from({ length: MAX_OPERATION_MATCHES + 5 }, (_, index) => ({
      name: `things.listThings${index}`,
      description: "List things.",
      inputSchema: {},
      requestPath: () => Promise.resolve("/"),
    }));
    expect(findOperations("things", many)).toHaveLength(MAX_OPERATION_MATCHES);
    expect(findOperations("things.listThings12", many)).toEqual([
      { name: "things.listThings12", description: "List things.", inputSchema: {} },
    ]);
  });

  it("encodes query input the way the web client does and names the field it refuses", async () => {
    const list = enrolledOperation("protocols.listProtocols");
    const url = new URL(
      await list.requestPath({
        search: "a&b=c d",
        page: 2,
        family: ["multispeq", "ambit"],
        sort: [{ field: "name", direction: "asc" }],
        unknownField: "dropped",
      }),
      "http://localhost",
    );
    expect(url.pathname).toBe("/api/v1/search");
    expect(url.search).toContain("query=a%26b%3Dc+d");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      view: "protocol",
      query: "a&b=c d",
      "sort[0][field]": "name",
      "sort[0][direction]": "asc",
      "family[0]": "multispeq",
      "family[1]": "ambit",
      page: "2",
    });

    const version = enrolledOperation("workbooks.getWorkbookVersion");
    const id = crypto.randomUUID();
    await expect(version.requestPath({ id, versionId: id })).resolves.toBe(
      `/api/v1/workbooks/${id}/versions/${id}`,
    );
    for (const versionId of ["..", "../x", "nope"]) {
      await expect(version.requestPath({ id, versionId })).rejects.toThrow(/versionId/);
    }
    await expect(list.requestPath({ pageSize: 500 })).rejects.toThrow(/pageSize/);
  });

  it("sends only the validated input and refuses what the route would", async () => {
    const list = enrolledOperation("protocols.listProtocols");
    const path = await list.requestPath({
      sort: [{ field: "name", direction: "asc", injected: "x" }],
      visibility: "public",
    });
    const url = new URL(path, "http://localhost");
    expect(url.pathname).toBe("/api/v1/search");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      view: "protocol",
      "sort[0][field]": "name",
      "sort[0][direction]": "asc",
      "visibility[0]": "public",
    });
    for (const page of [true, "2", null]) {
      await expect(list.requestPath({ page })).rejects.toThrow(/→ at page/);
    }
    await expect(
      list.requestPath({
        sort: [
          { field: "name", direction: "asc" },
          { field: "name", direction: "desc" },
        ],
      }),
    ).rejects.toThrow(/unique/);
  });

  it(`refuses a request longer than ${MAX_OPERATION_REQUEST_BYTES} bytes by its longest field`, async () => {
    const list = enrolledOperation("protocols.listProtocols");
    const fits = "a".repeat(MAX_OPERATION_REQUEST_BYTES - 100);
    await expect(list.requestPath({ search: fits })).resolves.toContain(fits);
    await expect(
      list.requestPath({ search: "ü".repeat(MAX_OPERATION_REQUEST_BYTES / 4), page: 1 }),
    ).rejects.toThrow(/longer than 8192 bytes, most of it `search`\. Shorten `search`/);
  });
});
