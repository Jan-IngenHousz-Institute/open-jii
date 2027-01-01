import { Injectable } from "@nestjs/common";

import type { AssistantThreadSummary } from "@repo/api/domains/assistant/assistant.schema";
import type { PaginatedList, PaginationQuery } from "@repo/api/shared/listing";

import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantThreadRepository } from "../../../core/repositories/assistant-thread.repository";

@Injectable()
export class ListThreadsUseCase {
  constructor(private readonly repository: AssistantThreadRepository) {}

  execute(
    userId: string,
    query: PaginationQuery,
  ): Promise<Result<PaginatedList<AssistantThreadSummary>>> {
    return this.repository.list(userId, query);
  }
}
