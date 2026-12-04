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

export class BetterAuthTokenVerifier implements McpTokenVerifier {
  private readonly jwksCacheKey = {};
  private lookupGeneration = 0;
  private keyState: {
    generation: number;
    loadedKeyIds: ReadonlySet<string>;
    failure?: { error: Error; retryAt: number };
  } = { generation: 0, loadedKeyIds: new Set() };

  constructor(private readonly readSigningKeys = () => auth.api.getJwks()) {}

  async verifyAccessToken(token: string): Promise<AuthInfo | null> {
    const header = readSigningHeader(token);
    if (!header) return null;

    let lookupGeneration = this.lookupGeneration;
    let claims: Awaited<ReturnType<typeof verifyBearerToken>>;
    try {
      claims = await verifyBearerToken(token, {
        jwksFetch: async () => {
          const generation = ++this.lookupGeneration;
          lookupGeneration = generation;
          const keys = await this.readSigningKeys();
          // A timed-out key read can finish after a newer lookup.
          if (generation >= this.keyState.generation) {
            this.keyState = {
              generation,
              loadedKeyIds: new Set(
                keys.keys.map(({ kid }) => kid).filter((kid) => typeof kid === "string"),
              ),
            };
          }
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
        const { loadedKeyIds, failure } = this.keyState;
        if (
          header.kid &&
          !loadedKeyIds.has(header.kid) &&
          failure &&
          Date.now() < failure.retryAt
        ) {
          throw failure.error;
        }
        return null;
      }
      const failure = new Error("Could not load MCP signing keys", { cause: error });
      if (lookupGeneration > this.keyState.generation) {
        this.keyState = {
          ...this.keyState,
          generation: lookupGeneration,
          failure: { error: failure, retryAt: Date.now() + JWKS_REFETCH_COOLDOWN_MS },
        };
      }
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
