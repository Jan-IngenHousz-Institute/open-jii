import { Module } from "@nestjs/common";
import type { MiddlewareConsumer, NestModule } from "@nestjs/common";
import { McpModule } from "@nestjs/mcp";

import { MCP_SCOPES, mcpIssuer, mcpResource } from "@repo/auth/mcp";

import { SkipSessionLookup } from "../common/guards/session.guard";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { OrganizationModule } from "../organizations/organization.module";
import { UserTools } from "../users/presentation/user.tools";
import { UserModule } from "../users/user.module";
import { BetterAuthTokenVerifier } from "./better-auth-token.verifier";
import {
  McpAvailabilityMiddleware,
  MCP_PATH,
  MCP_RESOURCE_METADATA_PATH,
} from "./mcp-availability.middleware";

@Module({
  imports: [
    AnalyticsModule,
    OrganizationModule,
    UserModule,
    McpModule.forRoot({
      name: "openjii",
      title: "openJII",
      version: "0.1.0",
      websiteUrl: "https://openjii.org",
      path: MCP_PATH,
      decorators: [SkipSessionLookup()],
      auth: {
        verifier: BetterAuthTokenVerifier,
        resource: mcpResource,
        authorizationServers: [mcpIssuer],
        scopesSupported: [MCP_SCOPES.read],
        requiredScopes: [MCP_SCOPES.read],
        resourceName: "openJII",
      },
    }),
  ],
  providers: [UserTools],
})
export class OpenJiiMcpModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(McpAvailabilityMiddleware)
      .forRoutes(MCP_PATH, MCP_RESOURCE_METADATA_PATH, `${MCP_RESOURCE_METADATA_PATH}${MCP_PATH}`);
  }
}
