import { Injectable } from "@nestjs/common";
import type { McpTokenVerifier } from "@nestjs/mcp";
import { isAPIError } from "better-auth/api";
import { verifyBearerToken } from "better-auth/oauth2";

import { mcpIssuer, mcpResource } from "@repo/auth/mcp";
import { auth } from "@repo/auth/server";

type AuthInfo = NonNullable<Awaited<ReturnType<McpTokenVerifier["verifyAccessToken"]>>>;

// Mirrors JWKS_REFETCH_COOLDOWN_MS in @better-auth/core/dist/oauth2/verify.mjs.
const JWKS_REFETCH_COOLDOWN_MS = 30_000;

@Injectable()
export class BetterAuthTokenVerifier implements McpTokenVerifier {
  private readonly jwksCacheKey = {};
  private lookupFailure?: { error: Error; retryAt: number };

  async verifyAccessToken(token: string): Promise<AuthInfo | null> {
    let claims: Awaited<ReturnType<typeof verifyBearerToken>>;
    try {
      claims = await verifyBearerToken(token, {
        jwksFetch: async () => {
          try {
            const keys = await auth.api.getJwks();
            this.lookupFailure = undefined;
            return keys;
          } catch (cause) {
            const error = new Error("Could not load MCP signing keys", { cause });
            this.lookupFailure = { error, retryAt: Date.now() + JWKS_REFETCH_COOLDOWN_MS };
            throw error;
          }
        },
        jwksCacheKey: this.jwksCacheKey,
        verifyOptions: { issuer: mcpIssuer, audience: mcpResource, algorithms: ["RS256"] },
      });
    } catch (error) {
      if (isAPIError(error) && error.status === "UNAUTHORIZED") {
        if (this.lookupFailure && Date.now() < this.lookupFailure.retryAt) {
          throw this.lookupFailure.error;
        }
        return null;
      }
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
