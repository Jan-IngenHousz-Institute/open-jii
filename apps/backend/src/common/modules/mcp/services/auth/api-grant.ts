import type { AuthInfo } from "@modelcontextprotocol/server";
import { ForbiddenException } from "@nestjs/common";
import { z } from "zod";

import { agentWritesEnabled, MCP_SCOPES, mcpResource } from "@repo/auth/mcp";
import { and, db, eq, oauthClients, oauthConsents } from "@repo/database";
import { API_READ, API_WRITE, API_POLICY } from "@repo/mcp/tool-registry";

const identity = z.object({
  userId: z.guid(),
  grantId: z.guid(),
  grantVersion: z.number().int().positive(),
});

async function liveGrant(authInfo: AuthInfo, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { clientId, scopes, extra } = authInfo;
  const actor = identity.safeParse(extra).data;
  if (!actor || !scopes.includes(MCP_SCOPES.read)) {
    throw new ForbiddenException("This operation requires a live API grant.");
  }

  // Access tokens outlive a disconnect. Read the original consent on every API call.
  const grants = await db
    .select({
      scopes: oauthConsents.scopes,
      resources: oauthConsents.resources,
      name: oauthClients.name,
      disabled: oauthClients.disabled,
      writePolicyVersion: oauthConsents.writePolicyVersion,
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
    !grant.scopes.includes(MCP_SCOPES.read)
  ) {
    throw new ForbiddenException("This app no longer has API access.");
  }
  const name = grant.name?.trim();
  return {
    scopes: grant.scopes,
    userId: actor.userId,
    grantId: actor.grantId,
    grantVersion: actor.grantVersion,
    writePolicyVersion: grant.writePolicyVersion,
    clientId,
    clientName: name?.length ? name : clientId,
  };
}

export async function apiGrant(auth: AuthInfo, signal?: AbortSignal) {
  if (!auth.scopes.includes(API_READ) || !auth.scopes.includes(MCP_SCOPES.read))
    throw new ForbiddenException();
  const { scopes, ...grant } = await liveGrant(auth, signal);
  if (grant.writePolicyVersion !== API_POLICY || !scopes.includes(API_READ))
    throw new ForbiddenException();
  const write =
    agentWritesEnabled &&
    [API_WRITE, MCP_SCOPES.write].every(
      (scope) => scopes.includes(scope) && auth.scopes.includes(scope),
    );
  return { ...grant, write };
}
