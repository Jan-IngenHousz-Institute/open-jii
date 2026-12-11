import { Inject, Injectable } from "@nestjs/common";

import type { DatabaseInstance } from "@repo/database";
import { and, eq, oauthClients, oauthConsents } from "@repo/database";

@Injectable()
export class AppConnectionRepository {
  constructor(@Inject("DATABASE") private readonly database: DatabaseInstance) {}

  async findAppName(clientId: string) {
    const apps = await this.database
      .select({ name: oauthClients.name })
      .from(oauthClients)
      .where(eq(oauthClients.clientId, clientId));
    return apps.at(0)?.name;
  }

  async findOwnedApproval(userId: string, consentId: string) {
    const approvals = await this.database
      .select({ consentId: oauthConsents.id, appName: oauthClients.name })
      .from(oauthConsents)
      .leftJoin(oauthClients, eq(oauthConsents.clientId, oauthClients.clientId))
      .where(and(eq(oauthConsents.id, consentId), eq(oauthConsents.userId, userId)));
    return approvals.at(0);
  }

  async hasOwnedApproval(userId: string, consentId: string) {
    const approvals = await this.database
      .select({ id: oauthConsents.id })
      .from(oauthConsents)
      .where(and(eq(oauthConsents.id, consentId), eq(oauthConsents.userId, userId)));
    return approvals.length > 0;
  }
}
