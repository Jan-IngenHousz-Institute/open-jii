import { Injectable } from "@nestjs/common";

import type { AssistantMemoryList } from "@repo/api/domains/assistant/assistant.schema";

import { success } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantMemoryRepository } from "../../../core/repositories/assistant-memory.repository";

@Injectable()
export class ListMemoriesUseCase {
  constructor(private readonly repository: AssistantMemoryRepository) {}

  async execute(userId: string): Promise<Result<AssistantMemoryList>> {
    const found = await this.repository.list(userId);
    return found.isFailure() ? found : success({ items: found.value });
  }
}
