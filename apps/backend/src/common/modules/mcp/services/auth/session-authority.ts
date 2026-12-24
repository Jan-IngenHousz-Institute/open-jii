import type { AuthInfo } from "@modelcontextprotocol/server";
import { ForbiddenException, HttpException, UnauthorizedException } from "@nestjs/common";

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
  /**
   * Whether the researcher lets the assistant make changes. While a change is being reserved, `db`
   * is that transaction, which holds row locks. Use no other connection or service here, and read the
   * setting `for share` so turning it off cannot slip in between.
   */
  mayChange(db: DbOrTx): Promise<boolean>;
}

/** The researcher may no longer use the assistant at all, so more than this one call has to end. */
export class AssistantAccessEnded extends HttpException {}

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

  // Each check may wait, and something may be revoked meanwhile, so the order matters here and in
  // `allowsChanges`. The flag comes first because it is the slowest. The session comes last because
  // both a sign-out and an account closure delete it.
  async resolve() {
    const principal = await this.openAccount();
    await this.requireSession();
    return principal;
  }

  /** The checks of `resolve`, with the setting read after the slow ones so a switch-off counts. */
  async allowsChanges() {
    await this.openAccount();
    const allowed = await this.changesAllowed(this.db);
    await this.requireSession();
    return allowed;
  }

  async permit(principal: OperationPrincipal, signal: AbortSignal) {
    // Reads outside the basic set are offered only to complete a change.
    if (!(await this.allowsChanges())) throw new ForbiddenException();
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

  private async openAccount() {
    if (!(await this.caller.mayUseAssistant())) throw new AssistantAccessEnded("Forbidden", 403);
    try {
      return await this.identity.resolve({ authInfo: this.agent });
    } catch (error) {
      if (error instanceof UnauthorizedException)
        throw new AssistantAccessEnded(error.message, 401);
      throw error;
    }
  }

  private async requireSession() {
    if (!(await this.hasLiveSession(this.db)))
      throw new AssistantAccessEnded("Your session has ended. Sign in again.", 401);
  }

  /** The server's switch for agent writes covers the assistant as it does connected apps. */
  private async changesAllowed(db: DbOrTx) {
    return agentWritesEnabled && (await this.caller.mayChange(db));
  }

  // Account closure locks the user before deleting sessions, so take the locks in that order.
  // `mayUseAssistant` may call other services, so it is asked before and after this, never here.
  private async holdForWrite(tx: Transaction) {
    const { userId } = this.caller.session;
    return (
      (await lockUserAccount(tx, userId)) &&
      (await isLivingUser(tx, userId)) &&
      (await this.hasLiveSession(tx, true)) &&
      (await this.changesAllowed(tx))
    );
  }

  /** With `hold`, the session cannot end before the transaction does. Lock the user first. */
  async hasLiveSession(db: DbOrTx, hold = false) {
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
