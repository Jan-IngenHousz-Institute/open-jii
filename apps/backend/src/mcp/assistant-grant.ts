import { UnauthorizedException } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";

import { MCP_SCOPES, mcpResource } from "@repo/auth/mcp";
import { and, eq, gt, sessions } from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const grants = new Map<
  string,
  { expiresAt: number; userId: string; active: () => Promise<boolean> }
>();

export async function mintAssistantGrant(
  database: DatabaseInstance,
  userId: string,
  sessionId: string,
) {
  const ttl = Number(
    process.env.NODE_ENV === "test" ? (process.env.ASSISTANT_TOKEN_TTL_SECONDS ?? 300) : 300,
  );
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 300)
    throw new RangeError("Invalid grant lifetime");
  const lookup = async () => {
    const rows = await database
      .select({ organizationId: sessions.activeOrganizationId, expires: sessions.expiresAt })
      .from(sessions)
      .where(
        and(
          eq(sessions.id, sessionId),
          eq(sessions.userId, userId),
          gt(sessions.expiresAt, new Date()),
        ),
      );
    return rows.at(0);
  };
  const session = await lookup();
  if (!session) throw new UnauthorizedException();
  const expiresAt = Math.floor(Math.min(Date.now() + ttl * 1000, session.expires.getTime()) / 1000);
  const token = "panel_" + randomBytes(32).toString("base64url");
  const key = digest(token);
  const revoke = () => {
    grants.delete(key);
    clearTimeout(timer);
  };
  const timer = setTimeout(revoke, Math.max(0, expiresAt * 1000 - Date.now())).unref();
  grants.set(key, { userId, expiresAt, active: async () => !!(await lookup()) });
  return { token, revoke, organizationId: session.organizationId };
}

export async function verifyAssistantGrant(token: string) {
  const key = digest(token);
  const grant = grants.get(key);
  if (
    !grant ||
    !(await grant.active()) ||
    grants.get(key) !== grant ||
    grant.expiresAt * 1000 <= Date.now()
  )
    return null;
  return {
    token,
    clientId: "openjii-assistant",
    scopes: [MCP_SCOPES.read],
    expiresAt: grant.expiresAt,
    resource: new URL(mcpResource),
    extra: { userId: grant.userId },
  };
}
