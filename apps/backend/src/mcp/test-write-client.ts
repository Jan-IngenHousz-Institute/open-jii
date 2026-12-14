import type { INestApplication } from "@nestjs/common";
import { connectMcpClient } from "@nestjs/mcp/testing";
import type { Mock } from "vitest";

import { mcpResource } from "@repo/auth/mcp";
import { MCP_SCOPES } from "@repo/mcp/tool-registry";

import { BetterAuthTokenVerifier } from "./better-auth-token.verifier";
import { OperationTools } from "./operation-tools";
import type { McpChangeStore } from "./operation-tools";

interface WriteClient {
  client: Awaited<ReturnType<typeof connectMcpClient>>;
  grant: { userId: string; clientId: string; grantId: string; clientName: string };
  begin: Mock<McpChangeStore["begin"]>;
  finish: Mock<McpChangeStore["finish"]>;
  requireWriteGrant: Mock;
  close(): Promise<void>;
}

export async function connectWriteClient(
  app: INestApplication,
  userId: string,
  store?: McpChangeStore,
): Promise<WriteClient> {
  const grant = {
    userId,
    clientId: crypto.randomUUID(),
    grantId: crypto.randomUUID(),
    clientName: "Test client",
  };
  const token = crypto.randomUUID();
  const verifier = vi
    .spyOn(app.get(BetterAuthTokenVerifier), "verifyAccessToken")
    .mockImplementation((presented) =>
      Promise.resolve(
        presented === token
          ? {
              token,
              resource: new URL(mcpResource),
              scopes: [MCP_SCOPES.read, MCP_SCOPES.write],
              clientId: grant.clientId,
              expiresAt: Math.floor(Date.now() / 1000) + 60,
              extra: { userId, grantId: grant.grantId },
            }
          : null,
      ),
    );
  const tools = app.get(OperationTools);
  const originals = Object.getOwnPropertyDescriptors(tools);
  const enabled = process.env.AGENT_WRITES_ENABLED;
  const begin = vi.fn<McpChangeStore["begin"]>(
    store
      ? (data, signal) => store.begin(data, signal)
      : () => Promise.resolve({ replayed: false as const, writeId: crypto.randomUUID() }),
  );
  const finish = vi.fn<McpChangeStore["finish"]>(
    store ? (id, result) => store.finish(id, result) : () => Promise.resolve(),
  );
  const requireWriteGrant = vi.fn().mockResolvedValue(grant);
  Object.assign(tools, { requireWriteGrant, store: { begin, finish } });
  process.env.AGENT_WRITES_ENABLED = "true";
  const restore = () => {
    verifier.mockRestore();
    Object.defineProperties(tools, originals);
    if (enabled === undefined) delete process.env.AGENT_WRITES_ENABLED;
    else process.env.AGENT_WRITES_ENABLED = enabled;
  };
  try {
    const client = await connectMcpClient(app, { token });
    return {
      client,
      grant,
      begin,
      finish,
      requireWriteGrant,
      close: async () => {
        try {
          await client.close();
        } finally {
          restore();
        }
      },
    };
  } catch (error) {
    restore();
    throw error;
  }
}
