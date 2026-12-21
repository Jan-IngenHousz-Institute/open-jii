import { Injectable } from "@nestjs/common";

import { tryCatch } from "../../../../common/utils/fp-utils";
import { AgentWriteRepository } from "../../../core/repositories/agent-write.repository";

@Injectable()
export class ListDisconnectedAppsUseCase {
  constructor(private readonly repository: AgentWriteRepository) {}
  execute(userId: string) {
    return tryCatch(() => this.repository.listDisconnected(userId));
  }
}
