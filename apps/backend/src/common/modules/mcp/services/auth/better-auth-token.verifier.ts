import type { McpTokenVerifier } from "@nestjs/mcp";
import { isAPIError } from "better-auth/api";
import { verifyBearerToken } from "better-auth/oauth2";
import { createHmac } from "node:crypto";
import { z } from "zod";

import { mcpIssuer, mcpResource } from "@repo/auth/mcp";
import { auth } from "@repo/auth/server";

import { clientIdDigestPrefix } from "../../../../config/agent-requests";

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
  private cachedKeys = { startedAt: 0, ids: new Set<string>() };
  private lookupState: {
    generation: number;
    failure?: { error: Error; retryAt: number };
  } = { generation: 0 };

  constructor(private readonly readSigningKeys = () => auth.api.getJwks()) {}

  async verifyAccessToken(token: string): Promise<AuthInfo | null> {
    const header = readSigningHeader(token);
    if (!header) return null;

    let lookupGeneration = this.lookupGeneration;
    let claims: Awaited<ReturnType<typeof verifyBearerToken>>;
    try {
      claims = await verifyBearerToken(token, {
        jwksFetch: async () => {
          const startedAt = Date.now();
          const generation = ++this.lookupGeneration;
          lookupGeneration = generation;
          const keys = await this.readSigningKeys();
          // Better Auth replaces cached keys by fetch start time.
          if (startedAt >= this.cachedKeys.startedAt) {
            this.cachedKeys = {
              startedAt,
              ids: new Set(
                keys.keys.map(({ kid }) => kid).filter((kid) => typeof kid === "string"),
              ),
            };
          }
          if (generation >= this.lookupState.generation) {
            this.lookupState = { generation };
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
        const { failure } = this.lookupState;
        if (
          header.kid &&
          !this.cachedKeys.ids.has(header.kid) &&
          failure &&
          Date.now() < failure.retryAt
        ) {
          throw failure.error;
        }
        return null;
      }
      const failure = new Error("Could not load MCP signing keys", { cause: error });
      if (lookupGeneration > this.lookupState.generation) {
        this.lookupState = {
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

    const grantId = z.guid().safeParse(claims.openjii_grant_id).data;
    const grantVersion = z.number().int().positive().safeParse(claims.openjii_grant_version).data;
    let logClientId: string | undefined;
    const prefix = clientIdDigestPrefix(claims.azp);
    if (prefix) {
      const secret = auth.options.secret ?? (await auth.$context).secret;
      const digest = createHmac("sha256", secret)
        .update("openjii/mcp/log-client-id/v1\0")
        .update(claims.azp)
        .digest("hex");
      logClientId = prefix + digest;
    }

    return {
      token,
      clientId: claims.azp,
      scopes: typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [],
      expiresAt: claims.exp,
      resource: new URL(mcpResource),
      extra: {
        userId: claims.sub,
        ...(grantId && grantVersion && { grantId, grantVersion }),
        ...(logClientId && { logClientId }),
      },
    };
  }
}
