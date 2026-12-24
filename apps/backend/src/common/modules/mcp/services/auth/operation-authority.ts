import type { AuthInfo } from "@modelcontextprotocol/server";
import { ForbiddenException } from "@nestjs/common";
import type { McpContext } from "@nestjs/mcp";

import type { WriteGrant } from "../dispatch/agent-write.port";
import type { ApiGrantService } from "./api-grant";
import type { McpIdentity } from "./mcp-tokens";
import type { OperationPrincipal } from "./operation-principal";

/** Decides whether a caller may run an operation now. Each call checks again, so nothing is cached. */
export interface OperationAuthority {
  /** Names the caller in log lines and puts them under the agent logging policy. */
  readonly agent: AuthInfo | undefined;
  resolve(): Promise<OperationPrincipal>;
  /** Permission for a published operation, asked right after `resolve`. */
  permit(
    principal: OperationPrincipal,
    signal: AbortSignal,
    mutation: boolean,
  ): WriteGrant | Promise<WriteGrant>;
  /** Asked again before a reserved write is sent, because the reservation may have waited. */
  recheck(principal: OperationPrincipal, signal: AbortSignal): Promise<void>;
}

export class ConnectedAppAuthority implements OperationAuthority {
  readonly agent: AuthInfo | undefined;

  constructor(
    private readonly identity: McpIdentity,
    private readonly grants: ApiGrantService,
    private readonly context: Pick<McpContext, "authInfo">,
  ) {
    this.agent = context.authInfo;
  }

  resolve() {
    return this.identity.resolve(this.context);
  }

  async permit(principal: OperationPrincipal, signal: AbortSignal, mutation: boolean) {
    if (!this.agent) throw new ForbiddenException();
    const grant = await this.grants.require(this.agent, signal);
    if (principal.id !== grant.userId || (mutation && !grant.write)) throw new ForbiddenException();
    return grant;
  }

  async recheck(principal: OperationPrincipal, signal: AbortSignal) {
    await this.permit(principal, signal, true);
  }
}
