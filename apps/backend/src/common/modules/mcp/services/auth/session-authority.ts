import type { AuthInfo } from "@modelcontextprotocol/server";
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";

import { agentWritesEnabled } from "@repo/auth/mcp";
import { and, eq, isLivingUser, lockUserAccount, sessions } from "@repo/database";
import type { DatabaseInstance, DbOrTx, Transaction } from "@repo/database";
import { API_POLICY } from "@repo/mcp/tool-registry";

import { ASSISTANT_CLIENT, isUuid } from "../../../../config/agent-requests";
import type { WriteGrant } from "../dispatch/agent-write.port";
import type { McpIdentity } from "./mcp-tokens";
import type { OperationAuthority } from "./operation-authority";
import type { OperationPrincipal } from "./operation-principal";

export interface AssistantCaller {
  /** Taken from the verified web session, never from a request body. */
  session: { id: string; userId: string };
  mayUseAssistant(): Promise<boolean>;
  /** Whether a change may run without a yes to it. Read again for every change. */
  changesWithoutAsking(): Promise<boolean>;
}

/** A researcher using the assistant in their own web session. */
export class SessionAuthority implements OperationAuthority {
  /** Identifies log lines only. It carries no token or scope, so it cannot authorize anything. */
  readonly agent: AuthInfo;

  constructor(
    private readonly db: DatabaseInstance,
    private readonly identity: McpIdentity,
    private readonly caller: AssistantCaller,
  ) {
    this.agent = {
      token: "",
      clientId: ASSISTANT_CLIENT.id,
      scopes: [],
      extra: { userId: caller.session.userId },
    };
  }

  // Each check may wait, and something may be revoked meanwhile, so the order matters. The flag comes
  // first because it is the slowest. The session comes last because both a sign-out and an account
  // closure delete it.
  async resolve() {
    if (!(await this.caller.mayUseAssistant())) throw new ForbiddenException();
    const principal = await this.identity.resolve({ authInfo: this.agent });
    if (!(await this.hasLiveSession(this.db)))
      throw new UnauthorizedException("Your session has ended. Sign in again.");
    return principal;
  }

  async permit(principal: OperationPrincipal, signal: AbortSignal, mutation: boolean) {
    await this.resolve();
    // The server's switch for agent writes covers the assistant as it does connected apps.
    if (mutation && !agentWritesEnabled) throw new ForbiddenException();
    signal.throwIfAborted();
    const grant: WriteGrant = {
      userId: principal.id,
      clientId: ASSISTANT_CLIENT.id,
      clientName: ASSISTANT_CLIENT.name,
      grantId: this.caller.session.id,
      grantVersion: 1,
      writePolicyVersion: API_POLICY,
      authorize: (tx) => this.holdForWrite(tx),
    };
    return grant;
  }

  // Account closure locks the user before deleting sessions, so take the locks in that order.
  // `mayUseAssistant` may call other services, so it is asked before and after this, never here.
  private async holdForWrite(tx: Transaction) {
    const { userId } = this.caller.session;
    return (
      (await lockUserAccount(tx, userId)) &&
      (await isLivingUser(tx, userId)) &&
      (await this.hasLiveSession(tx, true))
    );
  }

  private async hasLiveSession(db: DbOrTx, hold = false) {
    const { id, userId } = this.caller.session;
    // An API key's stand-in session need not have a UUID, which Postgres would reject.
    if (!isUuid(id)) return false;
    const query = db
      .select({ expiresAt: sessions.expiresAt })
      .from(sessions)
      .where(and(eq(sessions.id, id), eq(sessions.userId, userId)));
    const rows = await (hold ? query.for("share") : query);
    // Compared after any wait for the row, during which the session may have expired.
    return rows.some(({ expiresAt }) => expiresAt > new Date());
  }
}
