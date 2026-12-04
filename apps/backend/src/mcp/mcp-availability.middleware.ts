import { Injectable } from "@nestjs/common";
import type { NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";

import { FEATURE_FLAGS } from "@repo/analytics";

import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { isSingleBearerAuthorization } from "./mcp-authorization-header";

export const MCP_PATH = "/mcp";
export const MCP_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";

@Injectable()
export class McpAvailabilityMiddleware implements NestMiddleware {
  constructor(private readonly analytics: AnalyticsAdapter) {}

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

    if (
      await this.analytics.isEnvironmentFeatureFlagEnabled(FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS, {
        allowStale: false,
      })
    ) {
      if (path !== MCP_PATH) {
        // Keep resource metadata uncached when the adapter sets its response headers.
        const setHeader = response.setHeader.bind(response) as Response["setHeader"];
        response.setHeader = (name, value) =>
          setHeader(name, name.toLowerCase() === "cache-control" ? "no-store" : value);
        response.setHeader("Cache-Control", "no-store");
      } else if (!isSingleBearerAuthorization(request.headersDistinct.authorization)) {
        // An impossible JWT sends every unusable credential through the same token refusal.
        request.headers.authorization = "Bearer -";
      }
      next();
      return;
    }

    response.set("Cache-Control", "no-store");
    if (path === MCP_PATH) {
      response.status(403).type("text/plain").send("External agent access is currently disabled");
      return;
    }
    response.sendStatus(404);
  }
}
