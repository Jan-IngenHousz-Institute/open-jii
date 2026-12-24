import { Global, Module } from "@nestjs/common";
import type { MiddlewareConsumer, NestModule, OnApplicationBootstrap } from "@nestjs/common";
import { McpModule } from "@nestjs/mcp";

import { mcpIssuer, mcpResource, mcpScopesSupported } from "@repo/auth/mcp";

import { configureOperationLogs } from "../../config/agent-log-fields";
import { SkipSessionLookup } from "../../guards/session.guard";
import { AnalyticsModule } from "../analytics/analytics.module";
import { ErrorReporterService } from "../analytics/services/errors/error-reporter.service";
import { reportMcpFailure } from "../analytics/services/errors/error-reporting.filter";
import { ApiGrantService } from "./services/auth/api-grant";
import { BetterAuthTokenVerifier } from "./services/auth/better-auth-token.verifier";
import {
  McpAvailabilityMiddleware,
  MCP_READ_SCOPES,
} from "./services/auth/mcp-availability.middleware";
import { MCP_PATH, MCP_RESOURCE_METADATA_PATH } from "./services/auth/mcp-routes";
import { McpCalls } from "./services/calls/mcp-calls";
import { OperationCatalogue } from "./services/catalogue/operation-catalogue";
import { AssistantOperations } from "./services/dispatch/assistant-operations";
import { InternalOperationDispatch } from "./services/dispatch/internal-operation-dispatch";
import { OperationTools } from "./services/dispatch/operation-tools";

@Module({
  providers: [
    { provide: BetterAuthTokenVerifier, useFactory: () => new BetterAuthTokenVerifier() },
  ],
  exports: [BetterAuthTokenVerifier],
})
class McpSigningModule {}

@Global()
@Module({
  imports: [
    AnalyticsModule,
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
          scopesSupported: mcpScopesSupported,
          requiredScopes: MCP_READ_SCOPES,
          resourceName: "openJII",
        },
      }),
    }),
  ],
  exports: [OperationCatalogue, McpCalls, ApiGrantService, AssistantOperations],
  providers: [
    ApiGrantService,
    OperationCatalogue,
    McpCalls,
    InternalOperationDispatch,
    OperationTools,
    AssistantOperations,
  ],
})
export class OpenJiiMcpModule implements NestModule, OnApplicationBootstrap {
  constructor(
    private readonly catalogue: OperationCatalogue,
    private readonly calls: McpCalls,
    private readonly reporter: ErrorReporterService,
    private readonly operations: OperationTools,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.catalogue.initialize();
    configureOperationLogs(this.catalogue);
    await this.calls.install(this.operations, (error, tool, request) =>
      reportMcpFailure(this.reporter, error, "tool", tool, request),
    );
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(McpAvailabilityMiddleware)
      .forRoutes(MCP_PATH, MCP_RESOURCE_METADATA_PATH, `${MCP_RESOURCE_METADATA_PATH}${MCP_PATH}`);
  }
}
