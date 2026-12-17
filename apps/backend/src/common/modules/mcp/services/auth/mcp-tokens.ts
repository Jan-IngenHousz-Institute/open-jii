import type { McpContext } from "@nestjs/mcp";

import type { OperationPrincipal } from "./operation-principal";

export const MCP_READ_BINDINGS = Symbol("MCP_READ_BINDINGS");

export abstract class McpIdentity {
  abstract resolve(context: Pick<McpContext, "authInfo">): Promise<OperationPrincipal>;
}
