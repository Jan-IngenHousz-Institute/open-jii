import { Controller, UseGuards } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { agentChangeContract } from "@repo/api/domains/agent-change/agent-change.contract";

import { AgentChangeStore } from "./agent-change-store.service";
import { InteractiveSessionGuard } from "./interactive-session.guard";

@Controller()
@UseGuards(InteractiveSessionGuard)
export class AgentWritesController {
  constructor(private readonly store: AgentChangeStore) {}

  @Implement(agentChangeContract.listAgentWrites)
  listAgentWrites(@Session() session: UserSession) {
    return implement(agentChangeContract.listAgentWrites).handler(({ input }) =>
      this.store.listForClient(session.user.id, input.clientId, input),
    );
  }
}
