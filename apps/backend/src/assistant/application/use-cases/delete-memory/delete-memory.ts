import { Injectable } from "@nestjs/common";

import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantMemoryRepository } from "../../../core/repositories/assistant-memory.repository";

@Injectable()
export class DeleteMemoryUseCase {
  constructor(private readonly repository: AssistantMemoryRepository) {}

  /** Without an id, deletes everything the assistant remembers of the researcher. */
  execute(userId: string, id?: string): Promise<Result<void>> {
    return this.repository.delete(userId, id);
  }
}
