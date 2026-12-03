import { Injectable } from "@nestjs/common";
import type { McpTokenVerifier } from "@nestjs/mcp";
import { verifyJwsAccessToken } from "better-auth/oauth2";

import { mcpIssuer, mcpResource } from "@repo/auth/mcp";
import { auth } from "@repo/auth/server";

type AuthInfo = NonNullable<Awaited<ReturnType<McpTokenVerifier["verifyAccessToken"]>>>;

const jwksCacheKey = {};

@Injectable()
export class BetterAuthTokenVerifier implements McpTokenVerifier {
  async verifyAccessToken(token: string): Promise<AuthInfo | null> {
    let claims: Awaited<ReturnType<typeof verifyJwsAccessToken>>;
    try {
      claims = await verifyJwsAccessToken(token, {
        jwksFetch: () => auth.api.getJwks(),
        jwksCacheKey,
        verifyOptions: { issuer: mcpIssuer, audience: mcpResource },
      });
    } catch {
      return null;
    }

    if (
      typeof claims.sub !== "string" ||
      !claims.sub ||
      typeof claims.exp !== "number" ||
      typeof claims.azp !== "string" ||
      !claims.azp
    ) {
      return null;
    }

    return {
      token,
      clientId: claims.azp,
      scopes: typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [],
      expiresAt: claims.exp,
      resource: new URL(mcpResource),
      extra: { userId: claims.sub },
    };
  }
}
