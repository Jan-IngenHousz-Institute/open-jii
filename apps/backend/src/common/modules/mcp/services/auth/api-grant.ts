import type { AuthInfo } from "@modelcontextprotocol/server";
import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import { z } from "zod";

import { apiPermissions, MCP_SCOPES } from "@repo/auth/mcp";
import type { DatabaseInstance, Transaction } from "@repo/database";
import { and, eq, oauthClients, oauthConsents } from "@repo/database";
import { API_READ, API_POLICY } from "@repo/mcp/tool-registry";

const identity = z.object({
  userId: z.guid(),
  grantId: z.guid(),
  grantVersion: z.number().int().positive(),
});

type GrantIdentity = z.infer<typeof identity> & { clientId: string };

@Injectable()
export class ApiGrantService {
  constructor(@Inject("DATABASE") private readonly db: DatabaseInstance) {}

  private async lookup(
    { userId, clientId, grantId, grantVersion }: GrantIdentity,
    tx?: Transaction,
  ) {
    const query = (tx ?? this.db)
      .select({
        scopes: oauthConsents.scopes,
        resources: oauthConsents.resources,
        name: oauthClients.name,
        disabled: oauthClients.disabled,
        writePolicyVersion: oauthConsents.writePolicyVersion,
      })
      .from(oauthConsents)
      .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
      .where(
        and(
          eq(oauthConsents.id, grantId),
          eq(oauthConsents.writeGrantVersion, grantVersion),
          eq(oauthConsents.userId, userId),
          eq(oauthConsents.clientId, clientId),
        ),
      );

    const rows = await (tx ? query.for("share") : query);
    return rows.at(0);
  }

  // Wait for earlier reservations before checking consent, then hold the grant through commit.
  async lockWrite(tx: Transaction, request: GrantIdentity & { writePolicyVersion: number }) {
    if (request.writePolicyVersion !== API_POLICY) return false;
    const grant = await this.lookup(request, tx);
    return !!grant && apiPermissions(grant).hasWriteGrant;
  }

  async require(auth: AuthInfo, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const { clientId, scopes, extra } = auth;
    const actor = identity.safeParse(extra).data;
    if (!actor || !scopes.includes(API_READ) || !scopes.includes(MCP_SCOPES.read))
      throw new ForbiddenException();
    const grant = await this.lookup({ ...actor, clientId });
    signal?.throwIfAborted();
    if (!grant) throw new ForbiddenException();
    const { read, write } = apiPermissions(grant, scopes);
    if (!read) throw new ForbiddenException();
    const name = grant.name?.trim();
    return {
      ...actor,
      clientId,
      clientName: name?.length ? name : clientId,
      writePolicyVersion: API_POLICY,
      write,
    };
  }
}
export type ApiGrant = Awaited<ReturnType<ApiGrantService["require"]>>;
