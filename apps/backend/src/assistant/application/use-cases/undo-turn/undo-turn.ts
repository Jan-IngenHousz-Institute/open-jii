import { Injectable, Logger } from "@nestjs/common";

import type { AssistantUndo } from "@repo/api/domains/assistant/assistant.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantChangeRepository } from "../../../core/repositories/assistant-change.repository";
import { AssistantTurnRepository } from "../../../core/repositories/assistant-turn.repository";
import type { OwnTurn } from "../../../core/repositories/assistant-turn.repository";
import { threadNotFound } from "../../../core/thread-not-found";
import { GetChangeUseCase } from "../get-change/get-change";
import { UndoChangeUseCase } from "../undo-change/undo-change";

/** Undoes what one answer changed, the last change first, and says why any of it stays. */
@Injectable()
export class UndoTurnUseCase {
  private readonly logger = new Logger(UndoTurnUseCase.name);

  constructor(
    private readonly turns: AssistantTurnRepository,
    private readonly changes: AssistantChangeRepository,
    private readonly undoChange: UndoChangeUseCase,
    private readonly getChange: GetChangeUseCase,
  ) {}

  async execute(asked: OwnTurn): Promise<Result<AssistantUndo[]>> {
    const wasSent = await this.turns.wasSent(asked);
    if (wasSent.isFailure()) return wasSent;
    if (!wasSent.value) return failure(threadNotFound());
    const found = await this.changes.ofTurns([asked.turnId], asked.userId);
    if (found.isFailure()) return found;

    const saved = found.value.filter(({ state }) => ["done", "partial"].includes(state));
    const undone: AssistantUndo[] = [];
    for (const { id } of saved.reverse()) {
      const own = { ...asked, changeId: id };
      const result = await this.undoChange.execute(own);
      if (result.isSuccess()) {
        undone.push(result.value);
        continue;
      }
      const change = await this.getChange.execute(own);
      // The undo was saved, and only its card could not be read.
      if (change.isSuccess() && change.value.state === "undone") {
        undone.push({ change: change.value, refusal: null });
        continue;
      }
      this.logger.warn({
        msg: "Could not undo a change",
        errorCode: ErrorCodes.ASSISTANT_CHANGE_NOT_UNDONE,
        changeId: id,
        error: result.error.code,
      });
      if (change.isFailure()) return change;
      undone.push({ change: change.value, refusal: "cannot_undo" });
    }
    return success(undone);
  }
}
