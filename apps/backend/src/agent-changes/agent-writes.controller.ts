import { Controller, Inject, UseGuards } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { agentChangeContract } from "@repo/api/domains/agent-change/agent-change.contract";
import type { AgentWrite } from "@repo/api/domains/agent-change/write.schema";
import type { DatabaseInstance } from "@repo/database";
import {
  agentWrites,
  and,
  desc,
  eq,
  experiments,
  gt,
  isNull,
  macros,
  oauthConsents,
  protocols,
  sql,
  workbooks,
} from "@repo/database";

import { AuthorizationService } from "../authorization/authorization.service";
import { AgentChangeStore } from "./agent-change-store.service";
import { InteractiveSessionGuard } from "./interactive-session.guard";

const targets = {
  workbook: workbooks,
  macro: macros,
  protocol: protocols,
  experiment: experiments,
};

function hasNamedTarget(kind: AgentWrite["targetKind"]): kind is keyof typeof targets {
  return Object.hasOwn(targets, kind);
}

@Controller()
@UseGuards(InteractiveSessionGuard)
export class AgentWritesController {
  constructor(
    @Inject("DATABASE") private readonly db: DatabaseInstance,
    private readonly store: AgentChangeStore,
    private readonly authorization: AuthorizationService,
  ) {}

  private async visibleEntry(userId: string, entry: AgentWrite) {
    const { targetKind, targetId } = entry;
    if (targetId && hasNamedTarget(targetKind)) {
      const decision = await this.authorization.can(userId, {
        resourceType: targetKind,
        resourceId: targetId,
        action: "read",
      });
      if (decision.allow) {
        const table = targets[targetKind];
        const rows = await this.db
          .select({ name: table.name })
          .from(table)
          .where(eq(table.id, targetId));
        const targetName = rows.at(0)?.name;
        if (targetName) return { ...entry, targetName };
      }
    }
    return { ...entry, targetId: null, targetName: undefined };
  }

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
    return implement(agentChangeContract.listAgentWrites).handler(async ({ input }) => {
      const userId = session.user.id;
      const result = await this.store.listForClient(userId, input.clientId, input);
      const items = await Promise.all(
        result.items.map((entry) => this.visibleEntry(userId, entry)),
      );
      return { ...result, items };
    });
  }
}
