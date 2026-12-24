import { HttpException, Injectable, Logger } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import type {
  AssistantChangeProblem,
  AssistantChangeState,
} from "@repo/api/domains/assistant/assistant.schema";
import { zRowRevision } from "@repo/api/shared/revision";
import type { Transaction } from "@repo/database";

import { AssistantAccessEnded } from "../../../common/modules/mcp/services/auth/session-authority";
import type { AssistantCaller } from "../../../common/modules/mcp/services/auth/session-authority";
import {
  ApprovalRequired,
  AssistantOperations,
} from "../../../common/modules/mcp/services/dispatch/assistant-operations";
import {
  DeclaredRefusal,
  GuardRefusal,
  RefusedWrite,
  WriteConflict,
} from "../../../common/modules/mcp/services/dispatch/internal-operation-dispatch";
import { ErrorCodes } from "../../../common/utils/error-codes";
import { AssistantChangeRepository } from "../../core/repositories/assistant-change.repository";
import type { NewChange } from "../../core/repositories/assistant-change.repository";
import { AssistantPreferencesRepository } from "../../core/repositories/assistant-preferences.repository";
import { ChangeRoutesService } from "./change-routes.service";

/**
 * A change that was started runs to its end, also when its answer is stopped, so it has a limit of
 * its own. Shorter than the time after which a change that still runs counts as lost.
 */
const CHANGE_LIMIT_MS = 15_000;

const zSaved = z.object({
  id: z.guid().optional(),
  name: z.string().optional(),
  revision: zRowRevision.optional(),
});

export interface SentChange {
  state: AssistantChangeState;
  problem: AssistantChangeProblem | null;
  /** Why it was refused, or why nobody can say whether it was saved. */
  error: unknown;
  itemId: string | null;
  itemTitle: string | null;
  revision: string | null;
}

/** Sends one recorded change and stores what became of it. */
@Injectable()
export class ChangeSenderService {
  private readonly logger = new Logger(ChangeSenderService.name);

  constructor(
    private readonly operations: AssistantOperations,
    private readonly changes: AssistantChangeRepository,
    private readonly preferences: AssistantPreferencesRepository,
    private readonly routes: ChangeRoutesService,
  ) {}

  /**
   * The change has to be marked as running before, by whoever may send it. Without a yes to it, it
   * becomes a proposal when the researcher wants to be asked by now.
   */
  async send(
    change: NewChange,
    asker: AssistantCaller,
    { isApproved = false } = {},
  ): Promise<SentChange> {
    const { id, operation, input, inputDigest } = change;
    const yes = { isNeeded: false };
    const caller = {
      ...asker,
      holdForWrite: async (tx: Transaction) => {
        const isHeld = (await asker.holdForWrite?.(tx)) ?? true;
        // Whoever found it too old while this process stood still has given the change up.
        if (!isHeld || !(await this.changes.isRunning(tx, id))) return false;
        // The mode counts until this write is reserved. From then on the change has started.
        yes.isNeeded = !isApproved && !(await this.preferences.holdAllowsChanges(tx, asker.userId));
        return !yes.isNeeded;
      },
    };
    let error: unknown = null;
    let result: unknown;
    try {
      const call = {
        ...{ name: operation, input, idempotencyKey: id },
        ...(isApproved && { approval: { operation, inputDigest } }),
      };
      const signal = AbortSignal.timeout(CHANGE_LIMIT_MS);
      if (await this.hasChangedSince(change, caller, signal)) {
        throw new WriteConflict("stale_source", undefined);
      }
      ({ result } = await this.operations.call(caller, call, signal));
    } catch (refusal) {
      error = refusal;
    }
    if (yes.isNeeded || error instanceof ApprovalRequired) {
      const proposed = await this.changes.propose(id);
      if (proposed.isSuccess() && proposed.value) {
        const { itemId = null, itemTitle = null } = change;
        return { state: "waiting", problem: null, error: null, itemId, itemTitle, revision: null };
      }
    }

    const outcome = await this.changes.outcome(id);
    // Without its record nobody can say so. Whoever reads the change later looks again.
    const state = (outcome.isSuccess() ? outcome.value : null) ?? "unknown";
    const problem = state === "failed" ? problemOf(error) : null;
    const saved = zSaved.safeParse(result).data ?? {};
    const newType = this.routes.makes(operation);
    const sent = {
      // A yes to something that is no longer there is not a failure.
      state: problem === "changed_since" && isApproved ? "expired" : state,
      ...{ problem, error },
      itemId: (newType ? saved.id : change.itemId) ?? null,
      itemTitle: (newType ? saved.name : null) ?? change.itemTitle ?? null,
      revision: state === "done" ? (saved.revision ?? afterEdit(change)) : null,
    } as const;
    const stored = await this.changes.finish(id, {
      ...{ state: sent.state, problem, revisionAfter: sent.revision },
      ...(newType && saved.id && { itemType: newType, itemId: saved.id }),
      itemTitle: sent.itemTitle,
    });
    // It is settled from the record of its write when somebody reads it.
    if (stored.isFailure()) {
      this.logger.warn({
        msg: "Could not store what became of a change",
        errorCode: ErrorCodes.ASSISTANT_CHANGE_NOT_STORED,
        changeId: id,
        error: stored.error.code,
      });
    }
    return sent;
  }

  /**
   * For an edit whose revision nobody has to give: whether the item still holds the values the
   * researcher saw when they said yes.
   */
  private async hasChangedSince(
    { operation, input, before }: NewChange,
    caller: AssistantCaller,
    signal: AbortSignal,
  ): Promise<boolean> {
    const read = this.routes.currentRead(operation, input);
    if (!read || "expectedRevision" in input) return false;
    try {
      const { result } = await this.operations.call(caller, read.call, signal);
      const now: unknown = JSON.parse(JSON.stringify(read.valuesIn(result)));
      return !isDeepStrictEqual(now, before);
    } catch (error) {
      if (!(error instanceof HttpException) || error instanceof AssistantAccessEnded) throw error;
      // To someone without access the item is not there.
      throw [403, 404].includes(error.getStatus()) ? new GuardRefusal("No access", 403) : error;
    }
  }
}

/** Null when it says nothing about the change: openJII failed, or the assistant's access ended. */
function problemOf(error: unknown): AssistantChangeProblem | null {
  if (error instanceof WriteConflict && error.code === "stale_source") return "changed_since";
  if (error instanceof AssistantAccessEnded) return null;
  if (error instanceof GuardRefusal) return "no_access";
  if (error instanceof DeclaredRefusal || error instanceof RefusedWrite) return "refused";
  const status = error instanceof HttpException ? error.getStatus() : 500;
  return status < 500 && status !== 403 ? "refused" : null;
}

/**
 * A saved edit moves the revision by exactly one, also when its answer did not come back. Only a
 * flow gets any later number.
 */
function afterEdit({ input, before, itemType, revisionBefore }: NewChange): string | null {
  const isEdit = before && "expectedRevision" in input && itemType !== "flow";
  if (!isEdit || !revisionBefore) return null;
  return String(BigInt(revisionBefore) + 1n);
}
