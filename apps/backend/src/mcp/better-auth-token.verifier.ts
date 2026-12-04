import { Injectable } from "@nestjs/common";
import type { McpTokenVerifier } from "@nestjs/mcp";
import { isAPIError } from "better-auth/api";
import { verifyBearerToken } from "better-auth/oauth2";
import { z } from "zod";

import { mcpIssuer, mcpResource } from "@repo/auth/mcp";
import { auth } from "@repo/auth/server";

type AuthInfo = NonNullable<Awaited<ReturnType<McpTokenVerifier["verifyAccessToken"]>>>;

// Mirrors JWKS_REFETCH_COOLDOWN_MS in @better-auth/core/dist/oauth2/verify.mjs.
const JWKS_REFETCH_COOLDOWN_MS = 30_000;
const SIGNING_ALGORITHM = "RS256";
const zSigningHeader = z.object({ alg: z.literal(SIGNING_ALGORITHM), kid: z.string().optional() });

function readSigningHeader(token: string) {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  const [header, payload] = token.split(".", 2);
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!claims || typeof claims !== "object" || Array.isArray(claims)) return null;
    return zSigningHeader.parse(JSON.parse(Buffer.from(header, "base64url").toString("utf8")));
  } catch {
    return null;
  }
}

@Injectable()
export class BetterAuthTokenVerifier implements McpTokenVerifier {
  private readonly jwksCacheKey = {};
  private loadedKeyIds = new Set<string>();
  private lookupFailure?: { error: Error; retryAt: number };

  async verifyAccessToken(token: string): Promise<AuthInfo | null> {
    const header = readSigningHeader(token);
    if (!header) return null;

    let claims: Awaited<ReturnType<typeof verifyBearerToken>>;
    try {
      claims = await verifyBearerToken(token, {
        jwksFetch: async () => {
          const keys = await auth.api.getJwks();
          this.loadedKeyIds = new Set(
            keys.keys.map(({ kid }) => kid).filter((kid) => typeof kid === "string"),
          );
          this.lookupFailure = undefined;
          return keys;
        },
        jwksCacheKey: this.jwksCacheKey,
        verifyOptions: {
          issuer: mcpIssuer,
          audience: mcpResource,
          algorithms: [SIGNING_ALGORITHM],
        },
      });
    } catch (error) {
      if (isAPIError(error) && error.status === "UNAUTHORIZED") {
        if (
          header.kid &&
          !this.loadedKeyIds.has(header.kid) &&
          this.lookupFailure &&
          Date.now() < this.lookupFailure.retryAt
        ) {
          throw this.lookupFailure.error;
        }
        return null;
      }
      const failure = new Error("Could not load MCP signing keys", { cause: error });
      this.lookupFailure = { error: failure, retryAt: Date.now() + JWKS_REFETCH_COOLDOWN_MS };
      throw failure;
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
