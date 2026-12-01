import { Module } from "@nestjs/common";
import { McpModule } from "@nestjs/mcp";
import { AllowAnonymous } from "@thallesp/nestjs-better-auth";

import { MCP_SCOPES, mcpIssuer, mcpResource, mcpScopesSupported } from "@repo/auth/mcp";

import { BetterAuthTokenVerifier } from "./better-auth-token.verifier";
import { OAuthMetadataController } from "./oauth-metadata.controller";

const INSTRUCTIONS = [
  "openJII is an open platform for plant phenotyping research.",
  "Every call acts as the signed-in researcher and sees exactly what they can open in the web app.",
  "Find things with `search` first, then read one by id. Ids are UUIDs.",
].join(" ");

/**
 * The platform's MCP server. Tools live beside the controllers of the domain they belong to;
 * this module only serves them. The endpoint is exempt from the session guard because an MCP
 * client carries an OAuth access token, which the module's own gate verifies.
 */
@Module({
  imports: [
    McpModule.forRoot({
      name: "openjii",
      title: "openJII",
      version: "0.1.0",
      websiteUrl: "https://openjii.org",
      instructions: INSTRUCTIONS,
      path: "mcp",
      decorators: [AllowAnonymous()],
      auth: {
        verifier: BetterAuthTokenVerifier,
        resource: mcpResource,
        authorizationServers: [mcpIssuer],
        scopesSupported: mcpScopesSupported,
        requiredScopes: [MCP_SCOPES.read],
        resourceName: "openJII",
      },
    }),
  ],
  controllers: [OAuthMetadataController],
})
export class OpenJiiMcpModule {}
