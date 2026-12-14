import { Controller, Header, UseGuards } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { agentChangeContract } from "@repo/api/domains/agent-change/agent-change.contract";

import { AgentChangeStore } from "./agent-change-store.service";
import { InteractiveSessionGuard } from "./interactive-session.guard";

@Controller()
export class RunResultController {
  constructor(private readonly store: AgentChangeStore) {}

  @Header("Cache-Control", "private, no-store")
  @Implement(agentChangeContract.getRunResult)
  getRunResult(@Session() session: UserSession) {
    return implement(agentChangeContract.getRunResult).handler(({ input }) =>
      this.store.getRunResult(session.user.id, input),
    );
  }

  @UseGuards(InteractiveSessionGuard)
  @Implement(agentChangeContract.recordRunResult)
  recordRunResult(@Session() session: UserSession) {
    return implement(agentChangeContract.recordRunResult).handler(({ input }) =>
      this.store.recordRunResult(session.user.id, input),
    );
  }
}
