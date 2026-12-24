import { Injectable } from "@nestjs/common";

import type { AssistantChange } from "@repo/api/domains/assistant/assistant.schema";

import { failure } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { changeClosed } from "../../../core/change-not-found";
import { AssistantChangeRepository } from "../../../core/repositories/assistant-change.repository";
import type { OwnChange } from "../../../core/repositories/assistant-change.repository";
import { GetChangeUseCase } from "../get-change/get-change";

@Injectable()
export class RejectChangeUseCase {
  constructor(
    private readonly changes: AssistantChangeRepository,
    private readonly getChange: GetChangeUseCase,
  ) {}

  async execute(asked: OwnChange): Promise<Result<AssistantChange>> {
    const found = await this.getChange.execute(asked);
    if (found.isFailure()) return found;
    const rejected = await this.changes.reject(asked);
    if (rejected.isFailure()) return rejected;
    const now = await this.getChange.execute(asked);
    // An Apply in another tab can have been first.
    return now.isSuccess() && now.value.state !== "rejected" ? failure(changeClosed()) : now;
  }
}
