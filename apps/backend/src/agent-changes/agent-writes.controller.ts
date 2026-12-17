import { Controller, Inject, UseGuards } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { agentChangeContract } from "@repo/api/domains/agent-change/agent-change.contract";
import type { DatabaseInstance } from "@repo/database";
import { agentWrites, and, desc, eq, gt, isNull, oauthConsents, sql } from "@repo/database";

import { AgentChangeStore } from "./agent-change-store.service";
import { InteractiveSessionGuard } from "./interactive-session.guard";

@Controller()
@UseGuards(InteractiveSessionGuard)
export class AgentWritesController {
  constructor(
    @Inject("DATABASE") private readonly db: DatabaseInstance,
    private readonly store: AgentChangeStore,
  ) {}

  @Implement(agentChangeContract.listDisconnectedApps)
  listDisconnectedApps(@Session() session: UserSession) {
    return implement(agentChangeContract.listDisconnectedApps).handler(async () =>
      this.db
        .selectDistinctOn([agentWrites.clientId], {
          userId: agentWrites.userId,
          clientId: agentWrites.clientId,
          clientName: agentWrites.clientName,
        })
        .from(agentWrites)
        .leftJoin(
          oauthConsents,
          and(
            eq(oauthConsents.clientId, agentWrites.clientId),
            eq(oauthConsents.userId, agentWrites.userId),
          ),
        )
        .where(
          and(
            eq(agentWrites.userId, session.user.id),
            isNull(oauthConsents.id),
            gt(agentWrites.createdAt, sql`statement_timestamp() - interval '90 days'`),
          ),
        )
        .orderBy(agentWrites.clientId, desc(agentWrites.createdAt), desc(agentWrites.id)),
    );
  }

  @Implement(agentChangeContract.listAgentWrites)
  listAgentWrites(@Session() session: UserSession) {
    return implement(agentChangeContract.listAgentWrites).handler(({ input }) =>
      this.store.listForClient(session.user.id, input.clientId, input),
    );
  }
}
