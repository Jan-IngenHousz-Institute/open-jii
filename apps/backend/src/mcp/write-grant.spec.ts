import { ForbiddenException } from "@nestjs/common";
import { randomUUID } from "node:crypto";

import { agentWritesEnabled, MCP_SCOPES, mcpResource } from "@repo/auth/mcp";
import { db, eq, oauthClients, oauthConsents, users } from "@repo/database";

import { requireWriteGrant } from "./write-grant";

describe("MCP writes", () => {
  it("requires both the token and the same live consent to allow writes", async () => {
    const clientId = randomUUID();
    const [user] = await db
      .insert(users)
      .values({ name: "Researcher", email: `${randomUUID()}@example.org` })
      .returning();
    const scopes = [MCP_SCOPES.read, MCP_SCOPES.write];
    const consent = {
      clientId,
      userId: user.id,
      scopes,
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
      await expect(requireWriteGrant(token, AbortSignal.abort(expired))).rejects.toBe(expired);
      for (const invalid of [
        { ...token, scopes: [MCP_SCOPES.read] },
        { ...token, extra: { userId: user.id } },
        { ...token, extra: { ...token.extra, userId: randomUUID() } },
        { ...token, extra },
        { ...token, extra: { ...extra, grantVersion: 2 } },
        { ...token, clientId: randomUUID() },
      ]) {
        await expect(requireWriteGrant(invalid)).rejects.toThrow(ForbiddenException);
      }
      if (!agentWritesEnabled) {
        await expect(requireWriteGrant(token)).rejects.toThrow(ForbiddenException);
        return;
      }
      await expect(requireWriteGrant(token)).resolves.toEqual({
        ...extra,
        clientId,
        clientName: "Notebook",
      });
      await db
        .update(oauthConsents)
        .set({ scopes: [MCP_SCOPES.read] })
        .where(eq(oauthConsents.id, grant.id));
      await expect(requireWriteGrant(token)).rejects.toThrow(ForbiddenException);
      await db.delete(oauthConsents).where(eq(oauthConsents.id, grant.id));
      await expect(requireWriteGrant(token)).rejects.toThrow(ForbiddenException);
      await db.insert(oauthConsents).values(consent);
      await expect(requireWriteGrant(token)).rejects.toThrow(ForbiddenException);
    } finally {
      await db.delete(oauthClients).where(eq(oauthClients.clientId, clientId));
      await db.delete(users).where(eq(users.id, user.id));
    }
  });
});
