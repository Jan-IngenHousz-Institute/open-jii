import { createAuthEndpoint, sessionMiddleware } from "better-auth/api";
import { z } from "zod";

import { and, db, eq, getTableColumns, gt, oauthClients, oauthConsents } from "@repo/database";

import { agentWritesEnabled, MCP_SCOPES, oauthConsentPageSize } from "./mcp.ts";

export const getOAuthConsents = createAuthEndpoint(
  "/oauth2/get-consents",
  {
    method: "GET",
    use: [sessionMiddleware],
    query: z.object({ after: z.uuid().optional() }),
    metadata: {
      openapi: { description: "Lists the current user's approvals in ascending ID order." },
    },
  },
  async (ctx) => {
    const { after } = ctx.query;
    const { writeGrantVersion: _version, ...columns } = getTableColumns(oauthConsents);
    const approvals = await db
      .select({ ...columns, appName: oauthClients.name })
      .from(oauthConsents)
      .innerJoin(oauthClients, eq(oauthConsents.clientId, oauthClients.clientId))
      .where(
        and(
          eq(oauthConsents.userId, ctx.context.session.user.id),
          after ? gt(oauthConsents.id, after) : undefined,
        ),
      )
      .orderBy(oauthConsents.id)
      .limit(oauthConsentPageSize);
    return ctx.json(
      approvals.map((approval) => ({
        ...approval,
        scopes: agentWritesEnabled
          ? approval.scopes
          : approval.scopes.filter((scope) => scope !== MCP_SCOPES.write),
      })),
    );
  },
);
