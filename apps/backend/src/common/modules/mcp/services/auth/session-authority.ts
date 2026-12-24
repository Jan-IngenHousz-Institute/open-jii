import type { AuthInfo } from "@modelcontextprotocol/server";
import { ForbiddenException, HttpException, UnauthorizedException } from "@nestjs/common";

import { agentWritesEnabled } from "@repo/auth/mcp";
import { isLivingUser, lockUserAccount } from "@repo/database";
import type { Transaction } from "@repo/database";
import { API_POLICY } from "@repo/mcp/tool-registry";

import { ASSISTANT_CLIENT } from "../../../../config/agent-requests";
import type { WriteGrant } from "../dispatch/agent-write.port";
import type { McpIdentity } from "./mcp-tokens";
import type { OperationAuthority } from "./operation-authority";
import type { OperationPrincipal } from "./operation-principal";

export interface AssistantCaller {
  /** Taken from the signed-in request, never from its body. */
  userId: string;
  mayUseAssistant(): Promise<boolean>;
  /** Whether a change may run without a yes to it. Read again for every change. */
  changesWithoutAsking(): Promise<boolean>;
  /** What else has to be true, and stay so until `tx` ends, for a write to be sent. */
  holdForWrite?(tx: Transaction): Promise<boolean>;
}

/** The researcher may no longer use the assistant at all, so more than this one call has to end. */
export class AssistantAccessEnded extends HttpException {}

/** A researcher using the assistant in their own web session. */
export class SessionAuthority implements OperationAuthority {
  /** Identifies log lines only. It carries no token or scope, so it cannot authorize anything. */
  readonly agent: AuthInfo;

  constructor(
    private readonly identity: McpIdentity,
    private readonly caller: AssistantCaller,
  ) {
    this.agent = {
      token: "",
      clientId: ASSISTANT_CLIENT.id,
      scopes: [],
      extra: { userId: caller.userId },
    };
  }

  // The flag comes first because it is the slowest, and the account may close meanwhile.
  async resolve() {
    if (!(await this.caller.mayUseAssistant())) throw new AssistantAccessEnded("Forbidden", 403);
    try {
      return await this.identity.resolve({ authInfo: this.agent });
    } catch (error) {
      if (error instanceof UnauthorizedException)
        throw new AssistantAccessEnded(error.message, 401);
      throw error;
    }
  }

  permit(principal: OperationPrincipal, signal: AbortSignal, mutation: boolean): WriteGrant {
    // The server's switch for agent writes covers the assistant as it does connected apps.
    if (mutation && !agentWritesEnabled) throw new ForbiddenException();
    signal.throwIfAborted();
    const { userId } = this.caller;
    return {
      userId: principal.id,
      clientId: ASSISTANT_CLIENT.id,
      clientName: ASSISTANT_CLIENT.name,
      // No consent stands behind it. The researcher's own id lets a repeat be recognized later too.
      grantId: userId,
      grantVersion: 1,
      writePolicyVersion: API_POLICY,
      authorize: async (tx: Transaction) =>
        (await lockUserAccount(tx, userId)) &&
        (await isLivingUser(tx, userId)) &&
        ((await this.caller.holdForWrite?.(tx)) ?? true),
    };
  }

  async recheck(_principal: OperationPrincipal, signal: AbortSignal) {
    await this.resolve();
    signal.throwIfAborted();
  }
}
