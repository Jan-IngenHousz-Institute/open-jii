import { Injectable } from "@nestjs/common";

import type { AssistantUndo } from "@repo/api/domains/assistant/assistant.schema";

import { failure, success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { changeNotFound } from "../../../core/change-not-found";
import { AssistantChangeRepository } from "../../../core/repositories/assistant-change.repository";
import type { OwnChange } from "../../../core/repositories/assistant-change.repository";
import { ChangeUndoService } from "../../services/change-undo.service";
import { GetChangeUseCase } from "../get-change/get-change";

@Injectable()
export class UndoChangeUseCase {
  constructor(
    private readonly changes: AssistantChangeRepository,
    private readonly undo: ChangeUndoService,
    private readonly getChange: GetChangeUseCase,
  ) {}

  async execute(asked: OwnChange): Promise<Result<AssistantUndo>> {
    const found = await this.changes.find(asked);
    if (found.isFailure()) return found;
    if (!found.value) return failure(changeNotFound());
    const undone = await this.undo.undo(found.value);
    if (undone.isFailure()) return undone;
    const change = await this.getChange.execute(asked);
    if (change.isFailure()) return change;
    return success({ change: change.value, refusal: undone.value });
  }
}
