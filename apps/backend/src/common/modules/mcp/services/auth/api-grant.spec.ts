import { ForbiddenException } from "@nestjs/common";
import { randomUUID } from "node:crypto";

import { agentWritesEnabled, MCP_SCOPES, mcpResource } from "@repo/auth/mcp";
import { db, eq, oauthClients, oauthConsents, users } from "@repo/database";
import { API_READ, API_WRITE, API_POLICY } from "@repo/mcp/tool-registry";

import { ApiGrantService } from "./api-grant";

describe("MCP writes", () => {
  const grants = new ApiGrantService(db);
  it("requires both the token and the same live consent to allow writes", async () => {
    const clientId = randomUUID();
    const [user] = await db
      .insert(users)
      .values({ name: "Researcher", email: `${randomUUID()}@example.org` })
      .returning();
    const scopes = [MCP_SCOPES.read, MCP_SCOPES.write, API_READ, API_WRITE];
    const consent = {
      clientId,
      userId: user.id,
      scopes,
      writePolicyVersion: API_POLICY,
      resources: [mcpResource],
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    try {
      await db.insert(oauthClients).values({ clientId, name: "Notebook", redirectUris: [] });
      const [grant] = await db.insert(oauthConsents).values(consent).returning();
      const extra = { userId: user.id, grantId: grant.id };
      const token = {
        clientId,
        scopes,
        extra: { ...extra, grantVersion: grant.writeGrantVersion },
        token: randomUUID(),
      };
      const expired = new Error("Dispatch deadline reached");
      await expect(grants.require(token, AbortSignal.abort(expired))).rejects.toBe(expired);
      for (const invalid of [
        { ...token, scopes: [MCP_SCOPES.read] },
        { ...token, extra: { userId: user.id } },
        { ...token, extra: { ...token.extra, userId: randomUUID() } },
        { ...token, extra },
        { ...token, extra: { ...extra, grantVersion: 2 } },
        { ...token, clientId: randomUUID() },
      ]) {
        await expect(grants.require(invalid)).rejects.toThrow(ForbiddenException);
      }

      await expect(grants.require(token)).resolves.toEqual({
        ...extra,
        write: agentWritesEnabled,
        grantVersion: grant.writeGrantVersion,
        writePolicyVersion: API_POLICY,
        clientId,
        clientName: "Notebook",
      });
      for (const writePolicyVersion of [0, 1, 2, 999]) {
        await db
          .update(oauthConsents)
          .set({ writePolicyVersion })
          .where(eq(oauthConsents.id, grant.id));
        await expect(grants.require(token)).rejects.toThrow(ForbiddenException);
      }
      await db
        .update(oauthConsents)
        .set({ scopes: [MCP_SCOPES.read], writePolicyVersion: API_POLICY })
        .where(eq(oauthConsents.id, grant.id));
      await expect(grants.require(token)).rejects.toThrow(ForbiddenException);
      await db.delete(oauthConsents).where(eq(oauthConsents.id, grant.id));
      await expect(grants.require(token)).rejects.toThrow(ForbiddenException);
      await db.insert(oauthConsents).values(consent);
      await expect(grants.require(token)).rejects.toThrow(ForbiddenException);
    } finally {
      await db.delete(oauthClients).where(eq(oauthClients.clientId, clientId));
      await db.delete(users).where(eq(users.id, user.id));
    }
  });
});
