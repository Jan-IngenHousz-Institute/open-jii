import { Controller, UseGuards } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { agentChangeContract } from "@repo/api/domains/agent-change/agent-change.contract";

import { AgentChangeStore } from "./agent-change-store.service";
import { InteractiveSessionGuard } from "./interactive-session.guard";

@Controller()
@UseGuards(InteractiveSessionGuard)
export class RunResultController {
  constructor(private readonly store: AgentChangeStore) {}

  @Implement(agentChangeContract.recordRunResult)
  recordRunResult(@Session() session: UserSession) {
    return implement(agentChangeContract.recordRunResult).handler(({ input }) =>
      this.store.recordRunResult(session.user.id, input),
    );
  }
}
