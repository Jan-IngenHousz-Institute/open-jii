import { contract } from "@repo/api/contract";

import {
  ENROLLED_OPERATIONS,
  MAX_OPERATION_MATCHES,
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
  it("enrols the seven first reads, each a GET route of the contract", () => {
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

  it("refuses to enrol a route that changes data", () => {
    expect(() => enrol("protocols", "deleteProtocol", "Delete a protocol.")).toThrow(/GET/);
    expect(() => enrol("macros", "createMacro", "Create a macro.")).toThrow(/GET/);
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
      "/api/v1/protocols?search=a%26b%3Dc+d&page=2&family%5B0%5D=multispeq&family%5B1%5D=ambit" +
        "&sort%5B0%5D%5Bfield%5D=name&sort%5B0%5D%5Bdirection%5D=asc",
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
});
