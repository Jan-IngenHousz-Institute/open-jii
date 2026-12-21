import { Global, Module } from "@nestjs/common";

import { MCP_AGENT_WRITES } from "../common/modules/mcp/services/dispatch/agent-write.port";
import { AgentWriteRetentionService } from "./application/services/agent-write-retention";
import { BeginAgentWriteUseCase } from "./application/use-cases/begin-agent-write/begin-agent-write";
import { FinishAgentWriteUseCase } from "./application/use-cases/finish-agent-write/finish-agent-write";
import { ListAgentWritesUseCase } from "./application/use-cases/list-agent-writes/list-agent-writes";
import { ListDisconnectedAppsUseCase } from "./application/use-cases/list-disconnected-apps/list-disconnected-apps";
import { AgentWriteRepository } from "./core/repositories/agent-write.repository";
import { AgentWriteAdapter } from "./presentation/agent-write.adapter";
import { AgentWritesController } from "./presentation/agent-writes.controller";
import { InteractiveSessionGuard } from "./presentation/interactive-session.guard";

@Global()
@Module({
  controllers: [AgentWritesController],
  providers: [
    AgentWriteRepository,
    AgentWriteAdapter,
    InteractiveSessionGuard,
    AgentWriteRetentionService,
    BeginAgentWriteUseCase,
    FinishAgentWriteUseCase,
    ListAgentWritesUseCase,
    ListDisconnectedAppsUseCase,
    { provide: MCP_AGENT_WRITES, useExisting: AgentWriteAdapter },
  ],
  exports: [MCP_AGENT_WRITES],
})
export class AgentWritesModule {}
