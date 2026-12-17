import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { z } from "zod";

import { and, db, eq, getTableColumns, gt, oauthClients, oauthConsents } from "@repo/database";
import { API_POLICY, API_READ } from "@repo/mcp/tool-registry";

import {
  agentWritesEnabled,
  validApiScopes,
  withoutWrites,
  mcpResource,
  MCP_SCOPES,
  oauthConsentPageSize,
} from "./mcp.ts";

export const getOAuthConsents = createAuthEndpoint(
  "/oauth2/get-consents",
  {
    method: "GET",
    use: [sessionMiddleware],
    query: z.object({ after: z.uuid().optional(), clientId: z.string().optional() }),
    metadata: {
      openapi: { description: "Lists the current user's approvals in ascending ID order." },
    },
  },
  async (ctx) => {
    const { after, clientId } = ctx.query;
    const {
      writeGrantVersion: _version,
      writeDeclined: _declined,
      ...columns
    } = getTableColumns(oauthConsents);
    const approvals = await db
      .select({ ...columns, appName: oauthClients.name, disabled: oauthClients.disabled })
      .from(oauthConsents)
      .innerJoin(oauthClients, eq(oauthConsents.clientId, oauthClients.clientId))
      .where(
        and(
          eq(oauthConsents.userId, ctx.context.session.user.id),
          clientId ? eq(oauthConsents.clientId, clientId) : undefined,
          after ? gt(oauthConsents.id, after) : undefined,
        ),
      )
      .orderBy(oauthConsents.id)
      .limit(oauthConsentPageSize);
    ctx.setHeader("x-openjii-write-policy", String(API_POLICY));
    return ctx.json(
      approvals.map(({ disabled, writePolicyVersion, ...approval }) => {
        const api =
          !disabled &&
          writePolicyVersion === API_POLICY &&
          validApiScopes(approval.scopes) &&
          approval.scopes.includes(API_READ) &&
          approval.resources?.includes(mcpResource) === true;
        const hasWriteGrant = api && approval.scopes.includes(MCP_SCOPES.write);
        const writable = agentWritesEnabled && hasWriteGrant;
        return {
          ...approval,
          writesEnabled: agentWritesEnabled,
          hasWriteGrant,
          writePolicyVersion: api ? writePolicyVersion : null,
          scopes: writable
            ? approval.scopes
            : withoutWrites(approval.scopes).filter((scope) => api || scope !== API_READ),
        };
      }),
    );
  },
);
