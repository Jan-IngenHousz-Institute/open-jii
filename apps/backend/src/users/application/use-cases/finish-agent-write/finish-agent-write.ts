import { Injectable } from "@nestjs/common";

import type { FinishWrite } from "../../../../common/modules/mcp/services/dispatch/agent-write.port";
import { tryCatch } from "../../../../common/utils/fp-utils";
import { AgentWriteRepository } from "../../../core/repositories/agent-write.repository";

@Injectable()
export class FinishAgentWriteUseCase {
  constructor(private readonly repository: AgentWriteRepository) {}
  execute(writeId: string, result: FinishWrite) {
    return tryCatch(() => this.repository.finish(writeId, result));
  }
}
