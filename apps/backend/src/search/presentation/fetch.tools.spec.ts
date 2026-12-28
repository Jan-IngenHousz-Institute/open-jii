import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { experimentContract } from "@repo/api/domains/experiment/experiment.contract";
import { macroContract } from "@repo/api/domains/macro/macro.contract";
import { protocolContract } from "@repo/api/domains/protocol/protocol.contract";
import {
  FETCH_MAX_CHARACTERS,
  zFetchItemType,
  zFetchToolOutput,
} from "@repo/api/domains/search/fetch.tools.schema";
import type { FetchItemType, FetchToolOutput } from "@repo/api/domains/search/fetch.tools.schema";
import { zSearchToolOutput } from "@repo/api/domains/search/search.tools.schema";
import { workbookContract } from "@repo/api/domains/workbook/workbook.contract";
import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";
import type * as AuthServer from "@repo/auth/server";
import { eq, macros, protocols, sql, workbooks } from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { ErrorReporterService } from "../../common/modules/analytics/services/errors/error-reporter.service";
import { MCP_PATH } from "../../common/modules/mcp/services/auth/mcp-routes";
import { assertSuccess } from "../../common/utils/fp-utils";
import { startPostHogFlagReceiver } from "../../test/posthog-flag-receiver";
import { TestHarness } from "../../test/test-harness";
import { DeleteUserUseCase } from "../../users/application/use-cases/delete-user/delete-user";
import { FETCH_CACHE_TTL_MS } from "./fetch.tools";

const app = TestHarness.App;
const fetchTool = TOOL_REGISTRY.fetch.name;
const types = ["experiment", "protocol", "macro", "workbook"] as const;

let auth: typeof AuthServer.auth;
let webBaseUrl: string;
let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>>;

beforeAll(async () => {
  ({ auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server"));
  postHog = await startPostHogFlagReceiver(() => ({
    [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true,
  }));
  vi.stubEnv("POSTHOG_KEY", "phc_test");
  vi.stubEnv("POSTHOG_HOST", postHog.origin);
  await app.setup({ useProductionBodyParser: true });
  webBaseUrl = app.module.get(ConfigService).getOrThrow<string>("email.baseUrl");
});

beforeEach(async () => {
  await app.beforeEach();
});

afterAll(async () => {
  await app.teardown();
  vi.unstubAllEnvs();
  await postHog.close();
});

async function tokenFor(sub: string) {
  const { token } = await auth.api.signJWT({
    body: {
      payload: {
        sub,
        iss: mcpIssuer,
        aud: mcpResource,
        exp: Math.floor(Date.now() / 1000) + 60,
        azp: "mcp-spec-client",
        scope: MCP_SCOPES.read,
      },
    },
  });
  return token;
}

const restRoutes = {
  experiment: experimentContract.getExperiment,
  protocol: protocolContract.getProtocol,
  macro: macroContract.getMacro,
  workbook: workbookContract.getWorkbook,
} as const;

async function restRefusal(type: FetchItemType, id: string, userId: string, status: number) {
  const path = app.resolveOrpcPath(restRoutes[type], { id });
  const response = await app.get(path).withAuth(userId).expect(status);
  return z.object({ message: z.string().min(1) }).parse(response.body).message;
}

// The first cell has a property the contract does not know and lacks the isCollapsed default.
const storedCells = [
  { id: "intro", type: "markdown", content: "# Stomata", legacyColour: "green" },
  { id: "notes", type: "markdown", content: "Leaf notes", isCollapsed: true },
];
const servedCells = [
  { id: "intro", type: "markdown", content: "# Stomata", isCollapsed: false },
  { id: "notes", type: "markdown", content: "Leaf notes", isCollapsed: true },
];

async function createItems(userId: string, visibility: "private" | "public" = "private") {
  const tag = crypto.randomUUID().slice(0, 8);
  const { experiment } = await app.createExperiment({
    name: `Stomata trial ${tag}`,
    description: "Chlorophyll fluorescence across a canopy",
    userId,
    visibility,
  });
  const protocol = await app.createProtocol({
    name: `Stomata protocol ${tag}`,
    code: [{ pulses: [20, 50], measure: "fluorescence" }],
    createdBy: userId,
    visibility,
  });
  const macro = await app.createMacro({
    name: `Stomata macro ${tag}`,
    language: "python",
    code: Buffer.from("output['phi2'] = 0.71\n", "utf8").toString("base64"),
    createdBy: userId,
    visibility,
  });
  const workbook = await app.createWorkbook({
    name: `Stomata workbook ${tag}`,
    createdBy: userId,
    visibility,
    cells: storedCells,
  });
  return { experiment, protocol, macro, workbook };
}

function pagePath(type: FetchItemType, id: string) {
  return `/platform/${type === "experiment" ? "experiments" : `${type}s`}/${id}`;
}

async function fetchItem(client: Client, args: Record<string, unknown>) {
  const result = await client.callTool({ name: fetchTool, arguments: args });
  expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
  const answer = zFetchToolOutput.parse(result.structuredContent);
  expect(result.content).toEqual([
    { type: "text", text: JSON.stringify(answer) },
    {
      type: "resource_link",
      uri: answer.uri,
      name: answer.title,
      mimeType: "application/json",
    },
  ]);
  return answer;
}

async function refusal(client: Client, args: Record<string, unknown>) {
  const result = await client.callTool({ name: fetchTool, arguments: args });
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
  return z.tuple([z.object({ type: z.literal("text"), text: z.string() })]).parse(result.content)[0]
    .text;
}

async function readError(client: Client, uri: string) {
  try {
    await client.readResource({ uri });
  } catch (error) {
    return z.object({ code: z.number(), message: z.string(), data: z.unknown() }).parse(error);
  }
  throw new Error(`Reading ${uri} succeeded`);
}

it("states the part size and how to continue in the description a model reads", () => {
  const { description } = TOOL_REGISTRY.fetch;
  expect(description).toContain(`${FETCH_MAX_CHARACTERS.toLocaleString("en-US")} characters`);
  for (const field of ["offset", "nextOffset", "revision"]) {
    expect(description).toContain(field);
  }
});

describe.each(["modern", "legacy"] as const)("fetch over %s", (era) => {
  async function connect(userId: string) {
    return connectMcpClient(app.application, { token: await tokenFor(userId), era });
  }

  it("reads each kind the researcher can open, by id with or without its type", async () => {
    const userId = await app.createTestUser();
    const { experiment, protocol, macro, workbook } = await createItems(userId);
    const client = await connect(userId);

    try {
      const expected = {
        experiment: {
          id: experiment.id,
          title: experiment.name,
          fields: {
            name: experiment.name,
            description: experiment.description,
            status: "active",
            visibility: "private",
            owner: { id: experiment.organizationId, name: null },
            workbookId: null,
            revision: "1",
          },
        },
        protocol: {
          id: protocol.id,
          title: protocol.name,
          fields: {
            name: protocol.name,
            revision: protocol.revision,
            family: protocol.family,
            visibility: "private",
            code: [{ pulses: [20, 50], measure: "fluorescence" }],
          },
        },
        macro: {
          id: macro.id,
          title: macro.name,
          fields: {
            name: macro.name,
            revision: macro.revision,
            codeHash: expect.stringMatching(/^[a-f0-9]{64}$/) as unknown,
            language: "python",
            code: "output['phi2'] = 0.71\n",
          },
        },
        workbook: {
          id: workbook.id,
          title: workbook.name,
          fields: {
            name: workbook.name,
            revision: workbook.revision,
            visibility: "private",
            cells: servedCells,
          },
        },
      } satisfies Record<FetchItemType, { id: string; title: string; fields: object }>;

      for (const type of types) {
        const { id, title, fields } = expected[type];
        for (const args of [{ id, type }, { id }]) {
          const answer = await fetchItem(client, args);
          expect(answer).toMatchObject({
            type,
            id,
            title,
            url: new URL(pagePath(type, id), webBaseUrl).href,
            uri: `openjii://${type}/${id}`,
            offset: 0,
            length: answer.content.length,
            nextOffset: null,
          });
          expect(JSON.parse(answer.content), type).toMatchObject(fields);
          expect(JSON.parse(answer.content), type).not.toHaveProperty("embargoUntil");
        }
      }
    } finally {
      await client.close();
    }
  });

  it("serves protocol code and workbook cells as the web API does", async () => {
    const userId = await app.createTestUser();
    const { protocol, workbook } = await createItems(userId);
    await app.database
      .update(protocols)
      .set({ code: sql`'null'::jsonb` })
      .where(eq(protocols.id, protocol.id));
    const client = await connect(userId);

    try {
      for (const [type, id, field] of [
        ["protocol", protocol.id, "code"],
        ["workbook", workbook.id, "cells"],
      ] as const) {
        const path = app.resolveOrpcPath(restRoutes[type], { id });
        const rest = z
          .record(z.string(), z.unknown())
          .parse((await app.get(path).withAuth(userId).expect(200)).body);
        const content = z
          .record(z.string(), z.unknown())
          .parse(JSON.parse((await fetchItem(client, { id, type })).content));
        expect(content[field], type).toEqual(rest[field]);
        expect(rest.revision).toMatch(/^[1-9]\d*$/);
        expect(content.revision).toBe(rest.revision);
      }
      expect(
        JSON.parse((await fetchItem(client, { id: protocol.id, type: "protocol" })).content),
      ).toMatchObject({ code: [{}] });
      expect(
        JSON.parse((await fetchItem(client, { id: workbook.id, type: "workbook" })).content),
      ).toMatchObject({ cells: servedCells });
    } finally {
      await client.close();
    }
  });

  it("refuses what the researcher cannot open with the web API's reason", async () => {
    const ownerId = await app.createTestUser();
    const readerId = await app.createTestUser();
    const items = await createItems(ownerId);
    const client = await connect(readerId);
    const ids = {
      experiment: items.experiment.id,
      protocol: items.protocol.id,
      macro: items.macro.id,
      workbook: items.workbook.id,
    };

    try {
      for (const type of types) {
        const message = await restRefusal(type, ids[type], readerId, 403);
        expect(message).toBe(`You cannot read this ${type}`);
        expect(await refusal(client, { id: ids[type], type })).toBe(message);
        expect(await refusal(client, { id: ids[type] })).toBe(message);
      }
    } finally {
      await client.close();
    }
  });

  it("answers not found for an unknown id or the wrong type, as the web API does", async () => {
    const userId = await app.createTestUser();
    const { protocol } = await createItems(userId);
    const unknown = crypto.randomUUID();
    const client = await connect(userId);

    try {
      for (const type of types) {
        const message = await restRefusal(type, unknown, userId, 404);
        expect(await refusal(client, { id: unknown, type })).toBe(message);
      }
      expect(await refusal(client, { id: unknown })).toBe(
        `No experiment, protocol, macro or workbook with ID ${unknown} was found`,
      );

      for (const type of ["experiment", "macro", "workbook"] as const) {
        const message = await restRefusal(type, protocol.id, userId, 404);
        expect(await refusal(client, { id: protocol.id, type })).toBe(message);
      }

      const malformed = await restRefusal("protocol", "invalid", userId, 400);
      expect(await refusal(client, { id: "invalid", type: "protocol" })).toBe(malformed);
      expect(await refusal(client, { id: "invalid" })).toBe(malformed);
    } finally {
      await client.close();
    }
  });

  it("asks for the type when more than one kind of item has the id", async () => {
    const userId = await app.createTestUser();
    const { protocol, workbook } = await createItems(userId);
    await app.database
      .update(workbooks)
      .set({ id: protocol.id })
      .where(eq(workbooks.id, workbook.id));
    const client = await connect(userId);

    try {
      expect(await refusal(client, { id: protocol.id })).toBe(
        `More than one item has ID ${protocol.id} (protocol, workbook); pass type to say which one to read`,
      );
      expect(await fetchItem(client, { id: protocol.id, type: "protocol" })).toMatchObject({
        type: "protocol",
        title: protocol.name,
      });
      expect(await fetchItem(client, { id: protocol.id, type: "workbook" })).toMatchObject({
        type: "workbook",
        title: workbook.name,
      });
    } finally {
      await client.close();
    }
  });

  it("reads the one item the caller can open when another kind has the same id", async () => {
    const readerId = await app.createTestUser();
    const otherId = await app.createTestUser();
    const { protocol } = await createItems(readerId);
    const { workbook } = await createItems(otherId);
    await app.database
      .update(workbooks)
      .set({ id: protocol.id })
      .where(eq(workbooks.id, workbook.id));
    const client = await connect(readerId);

    try {
      expect(await fetchItem(client, { id: protocol.id })).toMatchObject({
        type: "protocol",
        title: protocol.name,
      });
    } finally {
      await client.close();
    }
  });

  it("refuses an id held by several unreadable items without naming their kinds", async () => {
    const ownerId = await app.createTestUser();
    const readerId = await app.createTestUser();
    const { protocol, macro, workbook } = await createItems(ownerId);
    await app.database
      .update(workbooks)
      .set({ id: protocol.id })
      .where(eq(workbooks.id, workbook.id));
    const client = await connect(readerId);
    const message = `You cannot read the item with ID ${protocol.id}`;

    try {
      expect(await refusal(client, { id: protocol.id })).toBe(message);
      await app.database.update(macros).set({ id: protocol.id }).where(eq(macros.id, macro.id));
      const text = await refusal(client, { id: protocol.id });
      expect(text).toBe(message);
      expect(text).not.toMatch(/protocol|macro|workbook/);
    } finally {
      await client.close();
    }
  });

  it.each(["", "#"])(
    "returns a long item in parts that join into the whole content (padding %j)",
    async (padding) => {
      const userId = await app.createTestUser();
      // One of the two paddings puts a part boundary inside a surrogate pair.
      const source = `${padding}${"🌱".repeat(FETCH_MAX_CHARACTERS * 1.2)}`;
      const macro = await app.createMacro({
        name: `Long macro ${padding.length}`,
        code: Buffer.from(source, "utf8").toString("base64"),
        createdBy: userId,
      });
      const client = await connect(userId);

      try {
        const parts: FetchToolOutput[] = [];
        let offset: number | null = 0;
        while (offset !== null) {
          const part = await fetchItem(client, {
            id: macro.id,
            type: "macro",
            offset,
            revision: parts[0]?.revision,
          });
          expect(part.offset).toBe(offset);
          expect(part.revision).toBe(parts[0]?.revision ?? part.revision);
          expect(part.content.length).toBeLessThanOrEqual(FETCH_MAX_CHARACTERS);
          expect(part.content).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
          parts.push(part);
          offset = part.nextOffset;
        }

        expect(parts.length).toBe(3);
        const whole = parts.map((part) => part.content).join("");
        expect(whole.length).toBe(parts[0].length);
        expect(JSON.parse(whole)).toMatchObject({ name: macro.name, code: source });

        const pastEnd = await refusal(client, {
          id: macro.id,
          offset: parts[0].length,
          revision: parts[0].revision,
        });
        expect(pastEnd).toBe(
          `offset must be below ${parts[0].length}, the length of this item's content`,
        );

        const inside = whole.search(/[\uDC00-\uDFFF]/);
        expect(
          await refusal(client, { id: macro.id, offset: inside, revision: parts[0].revision }),
        ).toBe(
          `offset ${inside} falls inside a character: offsets count UTF-16 code units, so pass the nextOffset the previous part returned`,
        );
      } finally {
        await client.close();
      }
    },
  );

  it("refuses a later part without the revision, or after the item changed", async () => {
    const userId = await app.createTestUser();
    const source = "a".repeat(FETCH_MAX_CHARACTERS * 1.2);
    const macro = await app.createMacro({
      name: "Edited macro",
      code: Buffer.from(source, "utf8").toString("base64"),
      createdBy: userId,
    });
    const client = await connect(userId);

    try {
      const first = await fetchItem(client, { id: macro.id, type: "macro" });
      expect(first.nextOffset).not.toBeNull();
      expect(await refusal(client, { id: macro.id, offset: first.nextOffset })).toBe(
        "revision is required when offset is above 0: pass the revision the earlier parts returned",
      );

      await app.database
        .update(macros)
        .set({ code: Buffer.from(`b${source.slice(1)}`, "utf8").toString("base64") })
        .where(eq(macros.id, macro.id));
      expect(
        await refusal(client, {
          id: macro.id,
          offset: first.nextOffset,
          revision: first.revision,
        }),
      ).toBe("This item changed after the earlier parts were read: read it again from offset 0");

      const again = await fetchItem(client, { id: macro.id, type: "macro" });
      expect(again.length).toBe(first.length);
      expect(again.revision).not.toBe(first.revision);
      expect(
        await fetchItem(client, {
          id: macro.id,
          offset: again.nextOffset,
          revision: again.revision,
        }),
      ).toMatchObject({ offset: again.nextOffset, revision: again.revision });
    } finally {
      await client.close();
    }
  });

  it.each([
    ["Latin-1, as the old web path saved it", btoa("temp = 25°C\n"), "temp = 25°C\n"],
    ["URL-safe base64", Buffer.from("#  😀", "utf8").toString("base64url"), "#  😀"],
  ])("reads macro source stored as %s, at the tool and at its address", async (_, code, source) => {
    const userId = await app.createTestUser();
    const macro = await app.createMacro({ name: "Stored macro", code, createdBy: userId });
    const client = await connect(userId);

    try {
      const answer = await fetchItem(client, { id: macro.id, type: "macro" });
      expect(JSON.parse(answer.content)).toMatchObject({ code: source });
      const read = await client.readResource({ uri: answer.uri });
      expect(read.contents[0]).toMatchObject({ text: JSON.stringify(answer) });
    } finally {
      await client.close();
    }
  });

  it("serves the same answer at each item's address, kept private to the caller", async () => {
    const userId = await app.createTestUser();
    const items = await createItems(userId);
    const client = await connect(userId);

    try {
      expect((await client.listResources()).resources).toEqual([]);
      const templates = (await client.listResourceTemplates()).resourceTemplates;
      expect(templates.map(({ uriTemplate }) => uriTemplate).sort()).toEqual(
        types.map((type) => `openjii://${type}/{id}`).sort(),
      );

      for (const type of types) {
        const { id } = items[type];
        const answer = await fetchItem(client, { id, type });
        const read = await client.readResource({ uri: answer.uri });
        expect(read.contents).toEqual([
          { uri: answer.uri, mimeType: "application/json", text: JSON.stringify(answer) },
        ]);
        if (era === "modern") {
          expect(read).toMatchObject({ ttlMs: FETCH_CACHE_TTL_MS, cacheScope: "private" });
        } else {
          expect(read).not.toHaveProperty("cacheScope");
        }
      }
    } finally {
      await client.close();
    }
  });

  it("keeps the owner's answer at each address while another account is refused", async () => {
    const ownerId = await app.createTestUser();
    const outsiderId = await app.createTestUser();
    const items = await createItems(ownerId);
    const owner = await connect(ownerId);
    const outsider = await connect(outsiderId);

    try {
      for (const type of types) {
        const uri = `openjii://${type}/${items[type].id}`;
        const first = await owner.readResource({ uri });
        expect(await readError(outsider, uri)).toMatchObject({
          code: -32602,
          data: { uri, status: 403 },
        });
        expect(await owner.readResource({ uri })).toEqual(first);
      }
    } finally {
      await owner.close();
      await outsider.close();
    }
  });

  it.each([
    [FETCH_MAX_CHARACTERS, null],
    [FETCH_MAX_CHARACTERS + 1, FETCH_MAX_CHARACTERS],
  ])("answers content of %i characters with nextOffset %j", async (size, nextOffset) => {
    const userId = await app.createTestUser();
    const macro = await app.createMacro({
      name: "Sized macro",
      code: Buffer.from("x", "utf8").toString("base64"),
      createdBy: userId,
    });
    const client = await connect(userId);
    const resize = async (codeLength: number) => {
      await app.database
        .update(macros)
        .set({ code: Buffer.from("x".repeat(codeLength), "utf8").toString("base64") })
        .where(eq(macros.id, macro.id));
    };

    try {
      const overhead = (await fetchItem(client, { id: macro.id, type: "macro" })).length - 1;
      await resize(size - overhead);
      const first = await fetchItem(client, { id: macro.id, type: "macro" });
      expect(first).toMatchObject({ length: size, nextOffset });
      expect(first.content.length).toBe(Math.min(size, FETCH_MAX_CHARACTERS));
      if (first.nextOffset !== null) {
        const last = await fetchItem(client, {
          id: macro.id,
          offset: first.nextOffset,
          revision: first.revision,
        });
        expect(last).toMatchObject({ offset: FETCH_MAX_CHARACTERS, nextOffset: null });
        expect(JSON.parse(first.content + last.content)).toMatchObject({
          code: "x".repeat(size - overhead),
        });
      }
    } finally {
      await client.close();
    }
  });

  it("answers another account at the address exactly as fetch does", async () => {
    const ownerId = await app.createTestUser();
    const readerId = await app.createTestUser();
    const items = await createItems(ownerId);
    const { protocol: publicProtocol } = await createItems(ownerId, "public");
    const owner = await connect(ownerId);
    const reader = await connect(readerId);

    try {
      for (const type of types) {
        const uri = `openjii://${type}/${items[type].id}`;
        const message = await refusal(reader, { id: items[type].id, type });
        expect(await readError(reader, uri)).toEqual({
          code: -32602,
          message,
          data: { uri, status: 403 },
        });
      }

      const answer = await fetchItem(reader, { id: publicProtocol.id });
      const read = await reader.readResource({ uri: answer.uri });
      expect(read.contents[0]).toMatchObject({ text: JSON.stringify(answer) });
      expect((await owner.readResource({ uri: answer.uri })).contents).toEqual(read.contents);
    } finally {
      await owner.close();
      await reader.close();
    }
  });

  it("refuses a closed account at an address without logging or reporting the refusal", async () => {
    const ownerId = await app.createTestUser();
    const readerId = await app.createTestUser();
    const items = await createItems(ownerId);
    const closedId = await app.createTestUser();
    const reader = await connect(readerId);
    const closed = await connect(closedId);
    assertSuccess(await app.module.get(DeleteUserUseCase).execute(closedId));
    const uri = `openjii://protocol/${items.protocol.id}`;
    const errorLog = vi.spyOn(Logger.prototype, "error");
    const report = vi.spyOn(ErrorReporterService.prototype, "report");

    try {
      expect(await readError(reader, uri)).toEqual({
        code: -32602,
        message: "You cannot read this protocol",
        data: { uri, status: 403 },
      });
      expect(await readError(closed, uri)).toEqual({
        code: -32602,
        message: "This tool needs an active openJII account.",
        data: { uri, status: 401 },
      });
      expect(errorLog).not.toHaveBeenCalled();
      expect(report).not.toHaveBeenCalled();
    } finally {
      errorLog.mockRestore();
      report.mockRestore();
      await reader.close();
      await closed.close();
    }
  });

  it("answers an address that names nothing with the spec's not-found error", async () => {
    const userId = await app.createTestUser();
    const { protocol } = await createItems(userId);
    const client = await connect(userId);

    try {
      for (const uri of [
        `openjii://protocol/${crypto.randomUUID()}`,
        `openjii://macro/${protocol.id}`,
        `openjii://dashboard/${crypto.randomUUID()}`,
      ]) {
        expect(await readError(client, uri), uri).toEqual({
          code: -32602,
          message: `Resource not found: ${uri}`,
          data: { uri },
        });
      }
      expect(await readError(client, "openjii://protocol/invalid")).toMatchObject({
        code: -32602,
        message: "Invalid id",
      });
    } finally {
      await client.close();
    }
  });

  it("links every search result that fetch can read", async () => {
    const userId = await app.createTestUser();
    const items = await createItems(userId);
    const client = await connect(userId);

    try {
      const result = await client.callTool({
        name: TOOL_REGISTRY.search.name,
        arguments: { query: "stomata" },
      });
      expect(result.isError).not.toBe(true);
      const blocks = z.array(z.object({ type: z.string() }).loose()).parse(result.content);
      const text = z.object({ type: z.literal("text"), text: z.string() }).parse(blocks[0]);
      expect(JSON.parse(text.text)).toEqual(result.structuredContent);
      const links = blocks.filter(({ type }) => type === "resource_link");
      expect(links).toHaveLength(types.length);
      expect(links).toEqual(
        expect.arrayContaining(
          types.map((type) => ({
            type: "resource_link",
            uri: `openjii://${type}/${items[type].id}`,
            name: items[type].name,
            mimeType: "application/json",
          })),
        ),
      );

      const { results } = zSearchToolOutput.parse(result.structuredContent);
      const hits = results.filter((hit) => zFetchItemType.safeParse(hit.type).success);
      expect(hits).toHaveLength(types.length);
      for (const hit of hits) {
        expect(await fetchItem(client, { id: hit.id, type: hit.type })).toMatchObject({
          type: hit.type,
          id: hit.id,
          title: hit.title,
          url: hit.url,
        });
      }
    } finally {
      await client.close();
    }
  });
});

it.each(["2026-07-28", "legacy"] as const)(
  "serves fetch and an address read over the HTTP endpoint (%s)",
  async (revision) => {
    const userId = await app.createTestUser();
    const { protocol } = await createItems(userId);
    const transport = new StreamableHTTPClientTransport(
      new URL(MCP_PATH, await app.application.getUrl()),
      { requestInit: { headers: { Authorization: `Bearer ${await tokenFor(userId)}` } } },
    );
    const client = new Client(
      { name: "openjii-fetch-spec", version: "1.0" },
      { versionNegotiation: { mode: revision === "legacy" ? "legacy" : { pin: revision } } },
    );

    try {
      await client.connect(transport);
      const answer = await fetchItem(client, { id: protocol.id });
      expect(answer).toMatchObject({ type: "protocol", uri: `openjii://protocol/${protocol.id}` });
      const read = await client.readResource({ uri: answer.uri });
      expect(read.contents).toEqual([
        { uri: answer.uri, mimeType: "application/json", text: JSON.stringify(answer) },
      ]);
      expect(read.cacheScope).toBe(revision === "legacy" ? undefined : "private");
    } finally {
      await client.close();
    }
  },
);
