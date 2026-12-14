import { Module } from "@nestjs/common";
import type { MiddlewareConsumer, NestModule } from "@nestjs/common";
import { McpModule } from "@nestjs/mcp";

import { mcpIssuer, mcpResource } from "@repo/auth/mcp";

import { SkipSessionLookup } from "../common/guards/session.guard";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { OrganizationModule } from "../organizations/organization.module";
import { UserTools } from "../users/presentation/user.tools";
import { UserModule } from "../users/user.module";
import { BetterAuthTokenVerifier } from "./better-auth-token.verifier";
import { InternalOperationDispatch } from "./internal-operation-dispatch";
import { McpAvailabilityMiddleware, MCP_READ_SCOPES } from "./mcp-availability.middleware";
import { McpCalls } from "./mcp-calls";
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH } from "./mcp-routes";
import { OperationTools } from "./operation-tools";
import { ValidateProtocolJsonTool } from "./validate-protocol-json.tool";
import { ValidateWorkbookDraftTool } from "./validate-workbook-draft.tool";

@Module({
  providers: [
    { provide: BetterAuthTokenVerifier, useFactory: () => new BetterAuthTokenVerifier() },
  ],
  exports: [BetterAuthTokenVerifier],
})
class McpSigningModule {}

@Module({
  imports: [
    AnalyticsModule,
    OrganizationModule,
    UserModule,
    McpSigningModule,
    McpModule.forRootAsync({
      path: MCP_PATH,
      decorators: [SkipSessionLookup()],
      imports: [McpSigningModule],
      inject: [BetterAuthTokenVerifier],
      useFactory: (verifier: BetterAuthTokenVerifier) => ({
        name: "openjii",
        title: "openJII",
        version: "0.1.0",
        websiteUrl: "https://openjii.org",
        auth: {
          verifier,
          resource: mcpResource,
          authorizationServers: [mcpIssuer],
          scopesSupported: MCP_READ_SCOPES,
          requiredScopes: MCP_READ_SCOPES,
          resourceName: "openJII",
        },
      }),
    }),
  ],
  providers: [
    UserTools,
    McpCalls,
    InternalOperationDispatch,
    OperationTools,
    ValidateProtocolJsonTool,
    ValidateWorkbookDraftTool,
  ],
})
export class OpenJiiMcpModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(McpAvailabilityMiddleware)
      .forRoutes(MCP_PATH, MCP_RESOURCE_METADATA_PATH, `${MCP_RESOURCE_METADATA_PATH}${MCP_PATH}`);
  }
}
