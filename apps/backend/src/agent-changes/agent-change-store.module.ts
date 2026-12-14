import { Global, Module } from "@nestjs/common";

import { MCP_CHANGE_STORE } from "../mcp/operation-tools";
import { AgentChangeStore } from "./agent-change-store.service";
import { InteractiveSessionGuard } from "./interactive-session.guard";
import { RunResultController } from "./run-result.controller";

@Global()
@Module({
  controllers: [RunResultController],
  providers: [
    AgentChangeStore,
    InteractiveSessionGuard,
    { provide: MCP_CHANGE_STORE, useExisting: AgentChangeStore },
  ],
  exports: [AgentChangeStore, InteractiveSessionGuard, MCP_CHANGE_STORE],
})
export class AgentChangeStoreModule {}
