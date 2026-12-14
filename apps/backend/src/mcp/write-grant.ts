import type { AuthInfo } from "@modelcontextprotocol/server";
import { ForbiddenException } from "@nestjs/common";
import { z } from "zod";

import { agentWritesEnabled, MCP_SCOPES, mcpResource } from "@repo/auth/mcp";
import { and, db, eq, oauthClients, oauthConsents } from "@repo/database";

const identity = z.object({
  userId: z.guid(),
  grantId: z.guid(),
  grantVersion: z.number().int().positive(),
});

export async function requireWriteGrant(authInfo: AuthInfo, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { clientId, scopes, extra } = authInfo;
  const actor = identity.safeParse(extra).data;
  if (
    !agentWritesEnabled ||
    !actor ||
    !scopes.includes(MCP_SCOPES.write) ||
    !scopes.includes(MCP_SCOPES.read)
  ) {
    throw new ForbiddenException("This operation requires write permission.");
  }

  // Access tokens outlive a disconnect. Read the original consent on every write.
  const grants = await db
    .select({
      scopes: oauthConsents.scopes,
      resources: oauthConsents.resources,
      name: oauthClients.name,
      disabled: oauthClients.disabled,
    })
    .from(oauthConsents)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
    .where(
      and(
        eq(oauthConsents.id, actor.grantId),
        eq(oauthConsents.writeGrantVersion, actor.grantVersion),
        eq(oauthConsents.userId, actor.userId),
        eq(oauthConsents.clientId, clientId),
      ),
    );
  signal?.throwIfAborted();
  const grant = grants.at(0);
  if (
    !grant ||
    grant.disabled ||
    !grant.resources?.includes(mcpResource) ||
    !grant.scopes.includes(MCP_SCOPES.write) ||
    !grant.scopes.includes(MCP_SCOPES.read)
  ) {
    throw new ForbiddenException("This app no longer has write permission.");
  }
  const name = grant.name?.trim();
  return {
    userId: actor.userId,
    grantId: actor.grantId,
    clientId,
    clientName: name?.length ? name : clientId,
  };
}
