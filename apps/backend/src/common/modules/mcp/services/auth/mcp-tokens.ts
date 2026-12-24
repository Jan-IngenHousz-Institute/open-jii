import type { McpContext } from "@nestjs/mcp";

import type { OperationPrincipal } from "./operation-principal";

export const MCP_READ_BINDINGS = Symbol("MCP_READ_BINDINGS");

/** All that a basic tool may read of its call, so that the in-app assistant can use it as well. */
export type BasicToolContext = Pick<McpContext, "authInfo" | "signal" | "requestInfo">;

export abstract class McpIdentity {
  abstract resolve(context: Pick<McpContext, "authInfo">): Promise<OperationPrincipal>;
}
