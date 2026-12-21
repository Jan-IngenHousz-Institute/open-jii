import { connectMcpClient } from "@nestjs/mcp/testing";

import { MCP_SCOPES, mcpResource } from "@repo/auth/mcp";
import { oauthClients, oauthConsents, eq } from "@repo/database";
import { API_POLICY, API_READ, API_WRITE } from "@repo/mcp/tool-registry";

import type { protocolEras, useMcpHarness } from "./mcp-harness";

export async function connectWriteClient(
  { app, tokenFor }: ReturnType<typeof useMcpHarness>,
  era: (typeof protocolEras)[number] = "modern",
) {
  const email = "conditional-" + crypto.randomUUID() + "@example.com";
  const userId = await app.createTestUser({ email });
  const clientId = crypto.randomUUID();
  const scopes = [MCP_SCOPES.read, API_READ, MCP_SCOPES.write, API_WRITE];
  await app.database
    .insert(oauthClients)
    .values({ clientId, name: "Local API test", redirectUris: [] });
  const [consent] = await app.database
    .insert(oauthConsents)
    .values({
      userId,
      clientId,
      scopes,
      resources: [mcpResource],
      writePolicyVersion: API_POLICY,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    .returning();
  const token = await tokenFor(userId, {
    azp: clientId,
    scope: scopes.join(" "),
    openjii_grant_id: consent.id,
    openjii_grant_version: consent.writeGrantVersion,
  });
  const client = await connectMcpClient(app.application, { era, token });
  const close = async () => {
    await client.close();
    await app.database.delete(oauthClients).where(eq(oauthClients.clientId, clientId));
  };
  return { userId, email, clientId, client, close };
}
