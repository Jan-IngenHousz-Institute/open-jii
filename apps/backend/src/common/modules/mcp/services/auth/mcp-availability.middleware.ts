import {
  bearerAuthChallengeResponse,
  getOAuthProtectedResourceMetadataUrl,
  OAuthError,
  OAuthErrorCode,
  verifyBearerToken,
} from "@modelcontextprotocol/server";
import { Injectable, Logger } from "@nestjs/common";
import type { NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { ServerResponse } from "node:http";

import { FEATURE_FLAGS } from "@repo/analytics";
import { MCP_SCOPES, mcpResource, mcpScopesSupported } from "@repo/auth/mcp";

import { runAsAgent } from "../../../../config/agent-requests";
import { AnalyticsAdapter } from "../../../analytics/analytics.adapter";
import { BetterAuthTokenVerifier } from "./better-auth-token.verifier";
import { isSingleBearerAuthorization } from "./mcp-authorization-header";
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH } from "./mcp-routes";

export const MCP_READ_SCOPES = [MCP_SCOPES.read];

const resource = new URL(mcpResource);
const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(resource);
// MCP SDK apps ask for exactly the scopes named here. Naming only the required one would leave
// their users no way to allow more. The user still picks each permission on the consent page.
const challengeOptions = { requiredScopes: mcpScopesSupported, resourceMetadataUrl };

@Injectable()
export class McpAvailabilityMiddleware implements NestMiddleware {
  private readonly logger = new Logger(McpAvailabilityMiddleware.name);

  constructor(
    private readonly analytics: AnalyticsAdapter,
    private readonly verifier: BetterAuthTokenVerifier,
  ) {}

  async use(request: Request, response: Response, next: NextFunction): Promise<void> {
    // The API edge matches the literal path, while Express also matches case and slash variants.
    const path = request.originalUrl.split("?", 1)[0];
    if (
      path !== MCP_PATH &&
      path !== MCP_RESOURCE_METADATA_PATH &&
      path !== `${MCP_RESOURCE_METADATA_PATH}${MCP_PATH}`
    ) {
      response.sendStatus(404);
      return;
    }

    const enabled = await this.analytics.isEnvironmentFeatureFlagEnabled(
      FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS,
      { allowStale: false },
    );
    if (!enabled) {
      response.set("Cache-Control", "no-store");
      if (path === MCP_PATH) {
        response.status(403).type("text/plain").send("External agent access is currently disabled");
      } else {
        response.sendStatus(404);
      }
      return;
    }

    if (path !== MCP_PATH) {
      // Keep resource metadata uncached when the adapter sets its response headers.
      response.setHeader = (name, value) => {
        ServerResponse.prototype.setHeader.call(
          response,
          name,
          name.toLowerCase() === "cache-control" ? "no-store" : value,
        );
        return response;
      };
      response.setHeader("Cache-Control", "no-store");
      next();
      return;
    }

    // Checked before the body is read. A request refused here names no verified caller or tool, so
    // it is not in the MCP call record, and with request logging off the backend writes no line.
    let caller: Awaited<ReturnType<typeof verifyBearerToken>>;
    try {
      if (!isSingleBearerAuthorization(request.headersDistinct.authorization)) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid token");
      }
      caller = await verifyBearerToken(request.headers.authorization, {
        requiredScopes: MCP_READ_SCOPES,
        expectedResource: resource,
        verifier: {
          verifyAccessToken: async (token) => {
            const info = await this.verifier.verifyAccessToken(token);
            if (!info) throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid token");
            return info;
          },
        },
      });
    } catch (error) {
      if (!(error instanceof OAuthError)) this.logger.error("MCP token verification failed", error);
      const refusal = bearerAuthChallengeResponse(error, challengeOptions);
      refusal.headers.forEach((value, name) => response.setHeader(name, value));
      response.setHeader("Connection", "close");
      response.status(refusal.status).end(await refusal.text());
      return;
    }
    runAsAgent(caller, next);
  }
}
