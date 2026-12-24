import { Global, Module } from "@nestjs/common";

import { McpIdentity } from "../common/modules/mcp/services/auth/mcp-tokens";
import { MCP_READ_BINDINGS } from "../common/modules/mcp/services/auth/mcp-tokens";
import { UserRepositoryModule } from "../users/core/repositories/user-repository.module";
import { AuthorizationService } from "./authorization.service";
import { CanAccessGuard } from "./can-access.guard";
import { CanCreateInOrgGuard } from "./can-create-in-org.guard";
import { EmailVisibilityService } from "./email-visibility.service";
import { McpCaller } from "./mcp-caller";
import { readBindingsProvider, ROUTE_ACCESS, routeAccessProvider } from "./native-read-bindings";

/**
 * Provides the single authorization entry point (org-scoped, per-resource) and
 * the route guards (`@CanAccess`, `@CanCreateInOrg`). Global so any feature module
 * can inject AuthorizationService / apply the guards without re-importing.
 */
@Global()
@Module({
  imports: [UserRepositoryModule],
  providers: [
    readBindingsProvider,
    routeAccessProvider,
    { provide: McpIdentity, useExisting: McpCaller },
    AuthorizationService,
    CanAccessGuard,
    CanCreateInOrgGuard,
    EmailVisibilityService,
    McpCaller,
  ],
  exports: [
    MCP_READ_BINDINGS,
    ROUTE_ACCESS,
    McpIdentity,
    AuthorizationService,
    CanAccessGuard,
    CanCreateInOrgGuard,
    EmailVisibilityService,
    McpCaller,
  ],
})
export class AuthorizationModule {}
