import { contract } from "@repo/api/contract";
import { TOOL_NAMES } from "@repo/mcp/tool-registry";

import {
  ENROLLED_OPERATIONS,
  MAX_OPERATION_MATCHES,
  MAX_OPERATION_REQUEST_BYTES,
  enrol,
  enrolReadPost,
  serializeDraft,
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
  "agentChanges.getRunResult",
];

describe("operation catalogue", () => {
  it("enrols the named reads, each a GET route of the contract", () => {
    expect(ENROLLED_OPERATIONS.map(({ name }) => name)).toEqual(FIRST_READS);
    for (const { name } of ENROLLED_OPERATIONS) {
      const [domain, procedure] = name.split(".");
      const routes = contract[domain as keyof typeof contract] as Record<
        string,
        { "~orpc": { route: { method?: string } } }
      >;
      expect(routes[procedure]["~orpc"].route.method, name).toBe("GET");
    }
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

  it("preserves nested validation input without a recursive serializer", () => {
    const contents = { optional: undefined, array: [1, true, null, undefined, { 'a"b': "Δ\n" }] };
    expect(serializeDraft(contents)).toBe(JSON.stringify(contents));
    const input = '{"code":' + '{"item":'.repeat(20000) + "[]" + "}".repeat(20001);
    expect(serializeDraft(JSON.parse(input))).toBe(input);
  });
  it("rejects POST reads outside the explicitly approved validation procedures", () => {
    expect(() => enrolReadPost("protocols", "createProtocol", "Save")).toThrow(/read-only POST/);
    expect(() => enrolReadPost("macros", "executeMacro", "Run")).toThrow(/read-only POST/);
    expect(() => enrolReadPost("workbooks", "publishWorkbookVersion", "Publish")).toThrow(
      /read-only POST/,
    );
  });

  it("keeps inline macro runs out of tools and the operation catalogue", () => {
    expect(TOOL_NAMES.filter((name) => /execute.*macro|run.*macro/i.test(name))).toEqual([]);
    expect(() => enrol("macros", "executeMacroInline", "Run inline code.")).toThrow(/GET/);
    expect(findOperations("macros.executeMacroInline").map(({ name }) => name)).not.toContain(
      "macros.executeMacroInline",
    );
    expect(() => enrolledOperation("macros.executeMacroInline")).toThrow(/not a read/);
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
    await expect(
      list.requestPath({
        search: "a&b=c d",
        page: 2,
        family: ["multispeq", "ambit"],
        sort: [{ field: "name", direction: "asc" }],
        unknownField: "dropped",
      }),
    ).resolves.toBe(
      "/api/v1/protocols?search=a%26b%3Dc+d&sort%5B0%5D%5Bfield%5D=name" +
        "&sort%5B0%5D%5Bdirection%5D=asc&family%5B0%5D=multispeq&family%5B1%5D=ambit&page=2",
    );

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
    expect(path).toBe(
      "/api/v1/protocols?sort%5B0%5D%5Bfield%5D=name&sort%5B0%5D%5Bdirection%5D=asc" +
        "&visibility%5B0%5D=public",
    );
    expect(path).not.toContain("injected");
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
