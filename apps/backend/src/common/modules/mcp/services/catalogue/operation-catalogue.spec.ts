import { asyncIteratorObject, oc } from "@orpc/contract";
import type { InferRouterContractInputs } from "@orpc/contract";
import { openapi, getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import { basicRead } from "@repo/api/shared/basic-read";
import { excludedFromBasicReads } from "@repo/api/shared/disclosure";

import {
  candidates,
  project,
  httpReads,
  enrolledOperation,
} from "../../../../../test/mcp/catalogue.fixture";
import { readCoverage } from "../../../../../test/mcp/mcp-read-coverage";
import { basicReads, published } from "../../../../../test/mcp/published-coverage";
import {
  OperationGuidance,
  MAX_OPERATION_REQUEST_BYTES,
  checkedTarget,
  invalidInput,
} from "../dispatch/operation-guidance";
import { contractOperations } from "./contract-operations";
import { MAX_OPERATION_MATCHES, buildReadCatalogue, findOperations } from "./operation-catalogue";
import type { Operation } from "./operation-catalogue";

type Inputs = InferRouterContractInputs<typeof contract>;
const id = crypto.randomUUID();

function httpRead(name: string) {
  const operation = enrolledOperation(name);
  if (!("requestPath" in operation)) throw new Error(`Expected an HTTP read for ${name}`);
  return operation;
}

describe("operation catalogue", () => {
  it("excludes an unsupported projection before tool registration", () => {
    const reads = buildReadCatalogue(contract, (...args) => {
      const projection = project(...args);
      return typeof projection === "string"
        ? projection
        : { ...projection, inputSchema: { type: "string" } };
    });
    expect(reads.map(({ name }) => name)).toEqual(httpReads.map(({ name }) => name));
  });

  it.each(["..", ".", ""])("keeps safe path guidance when %j cannot be encoded", async (value) => {
    const read = basicRead("Read one sample.")
      .meta(openapi({ method: "GET", path: "/api/v1/samples/{id}" }))
      .input(z.object({ id: z.string() }))
      .output(z.object({ name: z.string() }));
    const [operation] = buildReadCatalogue({ samples: { read } });
    if (!("requestPath" in operation)) throw new Error("Missing HTTP read");
    const error = await operation.requestPath({ id: value }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(OperationGuidance);
    expect(error).toMatchObject({ status: 400, message: "Invalid input. Check the request path." });
  });

  it("never quotes unknown query keys, record keys or validation messages", () => {
    const schema = { properties: { page: {} } };
    const error = new z.ZodError([
      { code: "custom", path: ["privateKey"], message: "private-message" },
    ]);
    expect(invalidInput(schema, error).message).toBe("Invalid input. Check the published schema.");
    const url = new URL(
      "https://local.invalid/?privateKey=" + "x".repeat(MAX_OPERATION_REQUEST_BYTES),
    );
    expect(() => checkedTarget(url, schema)).toThrow(
      "Invalid input. The request URL exceeds 8192 bytes. Shorten the path or query.",
    );
  });

  it("adapts discovery, schemas and dispatch to a contract-only change or removal", async () => {
    const name = "experiments.getExperimentSummary";
    const path = "/api/v1/experiments/{id}/summary";
    const initial = basicRead("Research summary for a single experiment.")
      .meta(openapi({ method: "GET", path, summary: "Research summary" }))
      .input(z.object({ id: z.guid() }))
      .output(z.object({ title: z.string() }));
    const updated = basicRead("List the subjects in an experiment summary.")
      .meta(openapi({ method: "GET", path: "/api/v1/experiments/{id}/summaries" }))
      .input(z.object({ id: z.guid(), limit: z.number().int().positive() }))
      .output(z.array(z.object({ subject: z.string() })));
    for (const [procedure, input, url] of [
      [initial, { id }, `/api/v1/experiments/${id}/summary`],
      [updated, { id, limit: 2 }, `/api/v1/experiments/${id}/summaries?limit=2`],
    ] as const) {
      const catalogue = buildReadCatalogue({ experiments: { getExperimentSummary: procedure } });
      const op = enrolledOperation(name, catalogue);
      expect(findOperations(name, catalogue)).toEqual([
        {
          name,
          description: op.description,
          inputSchema: op.inputSchema,
          outputSchema: op.outputSchema,
        },
      ]);
      if (!("requestPath" in op)) throw new Error("Missing HTTP read");
      await expect(op.requestPath(input)).resolves.toBe(url);
      if (procedure === initial) {
        expect(op.description).toContain("Research summary");
        expect(op.outputSchema).toMatchObject({ properties: { title: { type: "string" } } });
      } else {
        expect(op.outputSchema).toMatchObject({
          type: "array",
          items: { properties: { subject: { type: "string" } } },
        });
        await expect(op.requestPath({ id })).rejects.toThrow(/limit/);
      }
    }
    const removed = buildReadCatalogue({ experiments: {} });
    expect(findOperations(name, removed)).toEqual([]);
    expect(() => enrolledOperation(name, removed)).toThrow(/not a read/);
  });

  it("reassesses a new domain when the same read changes its disclosure or shape", async () => {
    const tag = crypto.randomUUID().slice(0, 8);
    const domain = `phenology${tag}`;
    const key = `seasonalIndex${tag}`;
    const name = `${domain}.${key}`;
    const path = `/api/v1/crop-stages-${tag}/{id}/index` as const;
    const route = openapi({ method: "GET", path });
    const input = z.object({ id: z.guid() });
    const result = z.object({ index: z.number() });
    const read = basicRead("Read the seasonal index.").meta(route).input(input);
    const available = buildReadCatalogue({ [domain]: { [key]: read.output(result) } });
    expect(findOperations(name, available).map((op) => op.name)).toEqual([name]);
    const op = enrolledOperation(name, available);
    if (!("requestPath" in op)) throw new Error("Missing HTTP read");
    await expect(op.requestPath({ id })).resolves.toBe(path.replace("{id}", id));

    const bindings = new Map([[path, true]]);
    const [before] = readCoverage(bindings, { [domain]: { [key]: read.output(result) } });
    expect(before).toMatchObject({ name, path, decision: "http" });
    const router = { [domain]: { [key]: read.output(result) } };
    expect(readCoverage(new Map(), router)).toEqual([
      { ...before, decision: "excluded", reason: "No native handler" },
    ]);
    expect(readCoverage(new Map([[path, false]]), router)).toEqual([
      { ...before, decision: "excluded", reason: "Incompatible native binding" },
    ]);
    for (const [changed, reason] of [
      [oc.meta(route).input(input).output(result), "Not approved for basic reads"],
      [
        read.output(result).meta({
          name: "broken",
          init: (meta) => ({ ...meta, basicRead: { description: "  " } }),
        }),
        "Invalid basic read declaration",
      ],
      [
        excludedFromBasicReads("device-state").meta(route).input(input).output(result),
        "Excluded from basic reads (device-state)",
      ],
      [
        read
          .output(result)
          .meta({ name: "unfamiliar", init: (meta) => ({ ...meta, unfamiliar: true }) }),
        "Unsupported procedure metadata",
      ],
      [
        read.output(result.extend({ devices: z.array(z.object({ certificateArn: z.string() })) })),
        "Protected fields",
      ],
    ] as const) {
      expect(readCoverage(bindings, { [domain]: { [key]: changed } })).toEqual([
        { ...before, decision: "excluded", reason },
      ]);
      const revised = buildReadCatalogue({ [domain]: { [key]: changed } });
      expect(findOperations(name, revised)).toEqual([]);
      expect(() => enrolledOperation(name, revised)).toThrow(/not a read/);
    }
  });

  it("retires compatibility aliases with their original deprecated procedures", () => {
    const entries = contractOperations();
    for (const { name, keys, procedure } of entries) {
      const route = getOpenAPIMeta(procedure);
      if (!route?.deprecated || !httpReads.some((read) => read.name === name)) continue;
      const [domain, key] = keys;
      const description = enrolledOperation(name).description;
      expect(description).toContain("search_globalSearch");
      expect(description).toContain('view="' + domain.slice(0, -1) + '"');
      expect(description).not.toContain("/api/");
      // Neither a removed resource nor a new deprecated contract at the old address inherits access.
      const replacement = oc.meta(openapi(route)).output(z.array(z.string()));
      for (const group of [{}, { [key]: replacement }]) {
        const revised = buildReadCatalogue({ [domain]: group });
        expect(findOperations(name, revised)).toEqual([]);
        expect(() => enrolledOperation(name, revised)).toThrow(/not a read/);
      }
    }
  });

  it("keeps ambiguous effects, sensitive shapes and unsupported transports out of ordinary reads", () => {
    const path = "/api/v1/experiments/{id}/summary";
    const approved = basicRead("Read a trial title.");
    const query = approved.meta(openapi({ method: "GET", path })).input(z.object({ id: z.guid() }));
    const result = z.object({ title: z.string() });
    const read = query.output(result);
    expect(
      buildReadCatalogue({
        experiments: {
          approveSummary: read.meta({
            name: "effect",
            init: (meta) => ({ ...meta, effect: "approval" }),
          }),
          getAndDeleteSummary: read.meta({
            name: "effect",
            init: (meta) => ({ ...meta, effect: "delete" }),
          }),
          getUnknown: read.meta({
            name: "effect",
            init: (meta) => ({ ...meta, effect: "unknown" }),
          }),
          listTokens: query.output(
            z.object({ rows: z.array(z.object({ accessToken: z.string() })) }),
          ),
          getBySession: approved
            .meta(openapi({ method: "GET", path }))
            .input(z.object({ id: z.guid(), sessionId: z.string() }))
            .output(result),
          getReport: approved.meta(openapi({ method: "POST", path })).output(result),
          listChanges: query.output(asyncIteratorObject(result)),
          listRaw: query.output(z.unknown()),
          getFile: approved
            .meta(openapi({ method: "GET", path: "/api/v1/experiments/{id}/data/files" }))
            .output(z.file()),
          getStats: approved
            .meta(openapi({ method: "GET", path: "/api/v1/admin/stats" }))
            .meta({ name: "admin", init: (meta) => ({ ...meta, admin: true }) })
            .output(result),
          getOld: read.meta(openapi({ method: "GET", path, deprecated: true })),
        },
      }),
    ).toEqual([]);
  });

  it("publishes only current contract reads, with identical lookup and dispatch keys", () => {
    const eligible = new Set(candidates.map((op) => op.name));
    const routes = contractOperations();
    expect(eligible.size).toBe(candidates.length);
    expect([...eligible].sort()).toEqual(
      basicReads(published)
        .map(({ name }) => name)
        .sort(),
    );
    for (const { name, procedure } of routes) {
      if (!eligible.delete(name)) {
        expect(
          findOperations(name, candidates).map((match) => match.name),
          name,
        ).not.toContain(name);
        expect(() => enrolledOperation(name), name).toThrow(/not a read/);
        continue;
      }
      const op = enrolledOperation(name);
      const meta = procedure["~orpc"].meta;
      expect(meta, name).toHaveProperty(["basicRead", "description"], expect.stringMatching(/\S/));
      expect(op.description.trim(), name).not.toBe("");
      expect(findOperations(name, candidates)).toEqual([
        {
          name,
          description: op.description,
          inputSchema: op.inputSchema,
          outputSchema: op.outputSchema,
        },
      ]);
      if ("requestPath" in op) expect(getOpenAPIMeta(procedure)?.method).toBe("GET");
    }
    expect([...eligible]).toEqual([]);
    expect(httpReads).toEqual(candidates.filter((op) => "requestPath" in op));
  });

  it.each([
    "experiments.watchExperimentTables",
    "experiments.getExportDownloadLinks",
    "iot.getCredentials",
    "iot.getIotDevice",
    "sharing.listGrants",
    "protocols.deleteProtocol",
    "protocols.toString",
  ])("excludes %s", (name) => {
    expect(() => enrolledOperation(name)).toThrow(/not a read/);
  });

  it("describes only the response body for detailed output and the projected views for search", () => {
    expect(httpRead("experiments.getExperimentTables").outputSchema.type).toBe("array");
    expect(JSON.stringify(httpRead("search.globalSearch").outputSchema)).not.toContain(
      "certificateArn",
    );
  });

  it("accepts only an empty object for a read without input", async () => {
    const groups = httpRead("iot.listIotDeviceGroups");
    await expect(groups.requestPath({})).resolves.toBe("/api/v1/device-groups");
    await expect(groups.requestPath({ userId: id })).rejects.toThrow(/Invalid input/);
  });
  it("publishes the search views with their own fields and encodes the parsed query", async () => {
    const operation = httpRead("search.globalSearch");
    const published = z.fromJSONSchema(operation.inputSchema);
    for (const input of [
      { query: "leaf", types: "protocol" },
      { view: "global", query: "leaf", types: ["device", "macro"], excludeTypes: "macro" },
      { view: "experiment", status: "active" },
      { view: "protocol", family: ["multispeq", "ambit"] },
      { view: "macro", fields: "summary", page: 1 },
      { view: "workbook", scope: "related" },
      { view: "organization", sort: [{ field: "resources", direction: "desc" }] },
    ] satisfies Inputs["search"]["globalSearch"][]) {
      expect(published.safeParse(input).success).toBe(true);
      await expect(operation.requestPath(input)).resolves.toMatch(/^\/api\/v1\/search\?/);
    }
    await expect(
      operation.requestPath({ view: "macro", query: " a&b=c d ", fields: "summary", page: 1 }),
    ).resolves.toBe("/api/v1/search?fields=summary&page=1&view=macro&query=a%26b%3Dc+d");
    await expect(operation.requestPath({ view: "workbook", query: "   " })).resolves.toBe(
      "/api/v1/search?view=workbook",
    );
    for (const input of [
      {},
      { query: "leaf", limit: true },
      { query: "leaf", types: "user" },
      { view: "macro", page: "2" },
      { view: "organization", page: 1 },
      { view: "protocol", filter: "my" },
      { view: "workbook", fields: "summary" },
      { view: "device" },
      { view: "device", status: "registered" },
      { view: "device", visibility: "public" },
      { view: "experiment", userId: id },
    ]) {
      expect(published.safeParse(input).success).toBe(false);
      await expect(operation.requestPath(input)).rejects.toThrow(/Invalid input/);
    }
    await expect(operation.requestPath({ query: "   " })).rejects.toThrow(/Invalid input/);
  });
  it("only sends the named target and never selects an organization from extra fields", async () => {
    const organizationId = crypto.randomUUID();
    const extra = { organizationId, activeOrganizationId: organizationId, userId: organizationId };
    for (const [operation, input] of [
      ["organizations.getOrganization", { id }],
      ["organizations.listOrganizationResources", { id }],
      ["organizations.listGranteeTeams", { id, resourceType: "workbook" }],
      ["sharing.searchGranteeOrganizations", { query: "Field", limit: 5 }],
    ] as const) {
      const read = httpRead(operation);
      const path = await read.requestPath(input);
      await expect(read.requestPath({ ...input, ...extra })).resolves.toBe(path);
    }
    await expect(httpRead("organizations.getOrganization").requestPath(extra)).rejects.toThrow(
      /Invalid input/,
    );
    await expect(
      httpRead("organizations.listGranteeTeams").requestPath({
        id,
        resourceType: "organization",
      }),
    ).rejects.toThrow(/Invalid input/);
    await expect(
      httpRead("sharing.searchGranteeOrganizations").requestPath({ limit: 51 }),
    ).rejects.toThrow(/Invalid input/);
  });
  it("ranks word matches", () => {
    expect(findOperations("delete", candidates)).toEqual([]);
    expect(
      findOperations("which macros are compatible with this protocol", candidates)[0].name,
    ).toBe("protocols.listCompatibleMacros");
    expect(
      findOperations("which protocols are compatible with this macro", candidates)[0].name,
    ).toBe("macros.listCompatibleProtocols");
    expect(findOperations("workbook version", candidates).map(({ name }) => name)).toEqual(
      expect.arrayContaining(["workbooks.listWorkbookVersions", "workbooks.getWorkbookVersion"]),
    );
  });

  it(`returns at most ${MAX_OPERATION_MATCHES} matches`, () => {
    const many: Operation[] = Array.from({ length: MAX_OPERATION_MATCHES + 5 }, (_, index) => ({
      template: "/api/v1/things",
      name: `things.listThings${index}`,
      description: "List things.",
      inputSchema: {},
      outputSchema: {},
      requestPath: () => Promise.resolve("/"),
    }));
    expect(findOperations("things", many)).toHaveLength(MAX_OPERATION_MATCHES);
    expect(findOperations("things.listThings12", many)).toEqual([
      {
        name: "things.listThings12",
        description: "List things.",
        inputSchema: {},
        outputSchema: {},
      },
    ]);
  });

  it("encodes query input the way the web client does and names the field it refuses", async () => {
    const list = httpRead("protocols.listProtocols");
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

    const version = httpRead("workbooks.getWorkbookVersion");
    for (const versionId of ["..", "../x", "nope"]) {
      await expect(version.requestPath({ id, versionId })).rejects.toThrow(/versionId/);
    }
    await expect(list.requestPath({ pageSize: 500 })).rejects.toThrow(/pageSize/);
  });

  it("sends only the validated input and refuses what the route would", async () => {
    const list = httpRead("protocols.listProtocols");
    const path = await list.requestPath({
      sort: [{ field: "name", direction: "asc", injected: "x" }],
      visibility: "public",
    });
    expect(path).toBe(
      "/api/v1/protocols?sort%5B0%5D%5Bfield%5D=name&sort%5B0%5D%5Bdirection%5D=asc" +
        "&visibility%5B0%5D=public",
    );
    expect(path).not.toContain("injected");
    for (const page of [0, true, "2", null]) {
      await expect(list.requestPath({ page })).rejects.toThrow(/Check `page`/);
    }
    await expect(
      list.requestPath({
        sort: [
          { field: "name", direction: "asc" },
          { field: "name", direction: "desc" },
        ],
      }),
    ).rejects.toThrow(/Check `sort`/);
  });

  it(`refuses a request longer than ${MAX_OPERATION_REQUEST_BYTES} bytes by its longest field`, async () => {
    const list = httpRead("protocols.listProtocols");
    const fits = "a".repeat(MAX_OPERATION_REQUEST_BYTES - 100);
    await expect(list.requestPath({ search: fits })).resolves.toContain(fits);
    await expect(
      list.requestPath({ search: "ü".repeat(MAX_OPERATION_REQUEST_BYTES / 4), page: 1 }),
    ).rejects.toThrow(/exceeds 8192 bytes\. Shorten `search`/);
  });
});
