import { Injectable } from "@nestjs/common";

import type { PaginationQuery } from "@repo/api/shared/listing";

import { tryCatch } from "../../../../common/utils/fp-utils";
import { AgentWriteRepository } from "../../../core/repositories/agent-write.repository";

@Injectable()
export class ListAgentWritesUseCase {
  constructor(private readonly repository: AgentWriteRepository) {}
  execute(userId: string, clientId: string, query: PaginationQuery = {}) {
    return tryCatch(() => this.repository.listForClient(userId, clientId, query));
  }
}
