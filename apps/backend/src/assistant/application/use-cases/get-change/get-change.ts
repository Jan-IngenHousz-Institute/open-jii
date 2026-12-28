import { Injectable } from "@nestjs/common";

import type { AssistantChange } from "@repo/api/domains/assistant/assistant.schema";

import { failure } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { changeNotFound } from "../../../core/change-not-found";
import { AssistantChangeRepository } from "../../../core/repositories/assistant-change.repository";
import type { OwnChange } from "../../../core/repositories/assistant-change.repository";
import { ChangeViewService } from "../../services/change-view.service";

@Injectable()
export class GetChangeUseCase {
  constructor(
    private readonly changes: AssistantChangeRepository,
    private readonly view: ChangeViewService,
  ) {}

  async execute(asked: OwnChange): Promise<Result<AssistantChange>> {
    const found = await this.changes.find(asked);
    if (found.isFailure()) return found;
    return found.value ? this.view.show(found.value) : failure(changeNotFound());
  }
}
