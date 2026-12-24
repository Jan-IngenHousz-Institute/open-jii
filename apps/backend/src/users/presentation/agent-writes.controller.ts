import { Controller, Logger, UseGuards } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { agentWriteContract } from "@repo/api/domains/agent-write/agent-write.contract";

import { InteractiveSessionGuard } from "../../common/guards/interactive-session.guard";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { ListAgentWritesUseCase } from "../application/use-cases/list-agent-writes/list-agent-writes";
import { ListDisconnectedAppsUseCase } from "../application/use-cases/list-disconnected-apps/list-disconnected-apps";

@Controller()
@UseGuards(InteractiveSessionGuard)
export class AgentWritesController {
  private readonly logger = new Logger(AgentWritesController.name);
  constructor(
    private readonly disconnected: ListDisconnectedAppsUseCase,
    private readonly writes: ListAgentWritesUseCase,
  ) {}
  @Implement(agentWriteContract.listDisconnectedApps)
  listDisconnectedApps(@Session() session: UserSession) {
    return implement(agentWriteContract.listDisconnectedApps).handler(async () => {
      const result = await this.disconnected.execute(session.user.id);
      return result.isSuccess() ? result.value : throwOrpcFailure(result, this.logger);
    });
  }
  @Implement(agentWriteContract.listAgentWrites)
  listAgentWrites(@Session() session: UserSession) {
    return implement(agentWriteContract.listAgentWrites).handler(async ({ input }) => {
      const result = await this.writes.execute(session.user.id, input.clientId, input);
      return result.isSuccess() ? result.value : throwOrpcFailure(result, this.logger);
    });
  }
}
