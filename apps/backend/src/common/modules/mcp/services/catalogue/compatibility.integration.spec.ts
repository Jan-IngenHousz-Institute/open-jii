import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpRegistry } from "@nestjs/mcp";
import { connectMcpClient } from "@nestjs/mcp/testing";
import { readFileSync } from "node:fs";
import { z } from "zod";

import { MCP_SCOPES } from "@repo/auth/mcp";
import { checkToolRegistry } from "@repo/mcp/check-tool-registry";
import { TOOL_NAMES, TOOL_REGISTRY } from "@repo/mcp/tool-registry";
import type { ToolName } from "@repo/mcp/tool-registry";

import {
  useMcpHarness,
  protocolEras,
  expectToolRefusal,
} from "../../../../../test/mcp/mcp-harness";
import { DeleteUserUseCase } from "../../../../../users/application/use-cases/delete-user/delete-user";
import { agentLogFields } from "../../../../config/agent-log-fields";
import { assertSuccess } from "../../../../utils/fp-utils";
import { MCP_PATH } from "../auth/mcp-routes";
import { OperationTools } from "../dispatch/operation-tools";
import { operationToolName } from "./operation-name";

const suite = useMcpHarness();
const { app, tokenFor } = suite;

describe("openJII tools", () => {
  const tool = { name: TOOL_REGISTRY.who_am_i.name, arguments: {} };

  async function expectRefusedAccount(token: string) {
    const client = await connectMcpClient(app.application, { token });
    try {
      const result = await client.callTool(tool);
      expectToolRefusal(result, "This tool needs an active openJII account.");
    } finally {
      await client.close();
    }
  }

  it("refuses a token for an account that never existed", async () => {
    await expectRefusedAccount(await tokenFor(crypto.randomUUID()));
  });

  it.each(protocolEras)(
    "refuses a closed account at every registered tool over %s",
    async (era) => {
      const userId = await app.createTestUser();
      await app.personalOrganizationId(userId);
      const token = await tokenFor(userId);
      const owner = await app.createTestUser();
      const { experiment } = await app.createExperiment({
        name: "Public experiment for caller verification",
        userId: owner,
        visibility: "public",
      });
      const { experiment: privateExperiment } = await app.createExperiment({
        name: "Private experiment for caller verification",
        userId: owner,
      });
      const samples = {
        who_am_i: {},
        search: { query: "experiment" },
        list_experiment_tables: { id: experiment.id },
        read_experiment_rows: { id: experiment.id, tableName: "raw_data" },
        list_experiments: {},
        fetch: { id: experiment.id },
        find_operation: { query: "protocols" },
        call_operation: { name: "protocols.listProtocols", input: {} },
      } satisfies Record<ToolName, Record<string, unknown>>;

      assertSuccess(await app.module.get(DeleteUserUseCase).execute(userId));

      const resource = new URL(MCP_PATH, await app.application.getUrl());
      const statuses: number[] = [];
      const transport = new StreamableHTTPClientTransport(resource, {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
        fetch: async (input, init) => {
          const outgoing = new Request(input, init);
          const isToolCall =
            outgoing.method === "POST" &&
            (await outgoing.clone().text()).includes('"method":"tools/call"');
          const response = await fetch(outgoing);
          if (isToolCall) statuses.push(response.status);
          return response;
        },
      });
      const client = new Client(
        { name: "openjii-closed-account-spec", version: "1.0" },
        { versionNegotiation: { mode: era === "modern" ? { pin: "2026-07-28" } : "legacy" } },
      );
      const expectClosed = async (name: ToolName, args: Record<string, unknown>) => {
        const result = await client.callTool({ name, arguments: args });
        expectToolRefusal(result, "This tool needs an active openJII account.", name);
      };

      try {
        await client.connect(transport);
        for (const { name } of Object.values(TOOL_REGISTRY)) {
          await expectClosed(name, samples[name]);
        }
        for (const id of [privateExperiment.id, crypto.randomUUID(), "invalid"]) {
          await expectClosed(TOOL_REGISTRY.fetch.name, { id });
        }
        const denied = await client.callTool({ name: "protocols_listProtocols", arguments: {} });
        expect(denied.isError).toBe(true);
        expect(denied.structuredContent).toBeUndefined();
        expect(statuses).toEqual(Array<number>(TOOL_NAMES.length + 4).fill(200));
      } finally {
        await client.close();
      }
    },
  );

  it("returns an empty organization list for a caller without a profile or memberships", async () => {
    const user = { name: "New Researcher", email: "new@example.com" };
    const id = await app.createTestUser({ ...user, createProfile: false });
    const client = await connectMcpClient(app.application, { token: await tokenFor(id) });
    try {
      const result = await client.callTool(tool);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({ user: { id, ...user }, organizations: [] });
    } finally {
      await client.close();
    }
  });

  it("returns only the personal account fields named in the read permission", async () => {
    const locale = new URL(
      "../../../../../../../../packages/i18n/locales/en-US/common.json",
      import.meta.url,
    );
    const {
      auth: {
        consent: { read },
      },
    } = z
      .object({ auth: z.object({ consent: z.object({ read: z.string() }) }) })
      .parse(JSON.parse(readFileSync(locale, "utf8")));

    const name = "Consent Researcher";
    const email = "consent-reader@example.com";
    const id = await app.createTestUser({ name, email });
    const client = await connectMcpClient(app.application, {
      token: await tokenFor(id, { scope: MCP_SCOPES.read }),
    });
    try {
      const result = await client.callTool(tool);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({ user: { id, name, email }, organizations: [] });
      expect(read).toMatch(/\bname\b/);
      expect(read).toMatch(/\bemail address\b/);
    } finally {
      await client.close();
    }
  });

  it("uses the token's account when the request also has another researcher's session cookie", async () => {
    const email = `browser-session-${crypto.randomUUID()}@example.com`;
    await suite.auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    const { otp } = await suite.auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
    if (!otp) throw new Error("No sign-in code was stored");
    const { headers } = await suite.auth.api.signInEmailOTP({
      body: { email, otp },
      returnHeaders: true,
    });
    const cookie = headers
      .getSetCookie()
      .map((entry) => entry.split(";", 1)[0])
      .join("; ");
    expect(await suite.auth.api.getSession({ headers: new Headers({ cookie }) })).toMatchObject({
      user: { email },
    });

    const researcher = { name: "Token Researcher", email: "token@example.com" };
    const id = await app.createTestUser(researcher);
    const token = await tokenFor(id);
    const client = new Client({ name: "mcp-spec", version: "1.0" });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(MCP_PATH, await app.application.getUrl()), {
          requestInit: { headers: { Authorization: `Bearer ${token}`, Cookie: cookie } },
        }),
      );
      const result = await client.callTool(tool);
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({ user: { id, ...researcher }, organizations: [] });
      expect(app.sessionLookup).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it.each(protocolEras)(
    "matches the registry and returns the signed-in researcher over the %s protocol",
    async (era) => {
      const user = { name: "MCP Researcher", email: "researcher@example.com" };
      const userId = await app.createTestUser(user);
      const organization = { name: "Phenotyping Lab", role: "member" } as const;
      const organizationId = await app.createOrganization(organization.name);
      await app.addOrganizationMember(organizationId, userId, organization.role);
      await app.createTestUser({ email: "someone-else@example.com" });
      const client = await connectMcpClient(app.application, {
        token: await tokenFor(userId),
        era,
      });

      try {
        const scopes = new Map(
          app.module.get(McpRegistry).tools.map(({ name, options }) => [name, options.scopes]),
        );
        expect([...scopes.keys()].sort()).toEqual([...TOOL_NAMES].sort());
        for (const name of TOOL_NAMES) {
          expect(agentLogFields({ tool: name, code: "private" })).toEqual({ tool: name });
        }
        const listing = await client.listTools();
        const catalogue = app.module.get(OperationTools).catalogue;
        const expected = [...TOOL_NAMES, ...catalogue.map(({ name }) => operationToolName(name))];
        expect(listing.tools.map(({ name }) => name).sort()).toEqual(expected.sort());
        for (const entry of catalogue) {
          const name = operationToolName(entry.name);
          const served = listing.tools.find((tool) => tool.name === name);
          expect(served).toMatchObject({
            annotations: { readOnlyHint: true },
            description: entry.description,
          });
          expect(agentLogFields({ tool: name, operation: entry.name, code: "private" })).toEqual({
            tool: name,
            operation: entry.name,
          });
        }
        const tools = listing.tools
          .filter((tool) => scopes.has(tool.name))
          .map((served) => ({
            ...served,
            scopes: scopes.get(served.name),
          }));
        expect(checkToolRegistry(Object.values(TOOL_REGISTRY), tools)).toEqual({
          missingEntries: [],
          missingTools: [],
          differences: [],
          duplicateServedNames: [],
        });
        expect(
          tools.find(({ name }) => name === TOOL_REGISTRY.fetch.name)?.inputSchema,
        ).toMatchObject({
          properties: {
            id: { type: "string", format: "uuid" },
            type: { enum: ["experiment", "protocol", "macro", "workbook"] },
            offset: { type: "integer", minimum: 0 },
            revision: { type: "string" },
          },
          required: ["id"],
        });
        const result = await client.callTool(tool);
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual({
          user: { id: userId, ...user },
          organizations: [{ id: organizationId, ...organization }],
        });
        expect(app.sessionLookup).not.toHaveBeenCalled();
      } finally {
        await client.close();
      }
    },
  );
});
