import { Injectable } from "@nestjs/common";
import type { McpTokenVerifier } from "@nestjs/mcp";
import { isAPIError } from "better-auth/api";
import { verifyBearerToken } from "better-auth/oauth2";

import { mcpIssuer, mcpResource } from "@repo/auth/mcp";
import { auth } from "@repo/auth/server";

type AuthInfo = NonNullable<Awaited<ReturnType<McpTokenVerifier["verifyAccessToken"]>>>;

@Injectable()
export class BetterAuthTokenVerifier implements McpTokenVerifier {
  private readonly jwksCacheKey = {};

  async verifyAccessToken(token: string): Promise<AuthInfo | null> {
    let claims: Awaited<ReturnType<typeof verifyBearerToken>>;
    try {
      claims = await verifyBearerToken(token, {
        jwksFetch: async () => {
          try {
            return await auth.api.getJwks();
          } catch (error) {
            throw new Error("Could not load MCP signing keys", { cause: error });
          }
        },
        jwksCacheKey: this.jwksCacheKey,
        verifyOptions: { issuer: mcpIssuer, audience: mcpResource, algorithms: ["RS256"] },
      });
    } catch (error) {
      if (isAPIError(error) && error.status === "UNAUTHORIZED") return null;
      throw error;
    }

    if (
      claims.cnf !== undefined ||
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
