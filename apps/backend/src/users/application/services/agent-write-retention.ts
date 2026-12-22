import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";

import { AgentWriteRepository } from "../../core/repositories/agent-write.repository";

@Injectable()
export class AgentWriteRetentionService {
  constructor(private readonly repository: AgentWriteRepository) {}
  @Cron("0 * * * *")
  async purge() {
    await this.repository.purge();
  }
}
