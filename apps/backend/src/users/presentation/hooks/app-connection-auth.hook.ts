import { Inject, Injectable, Logger } from "@nestjs/common";
import { AfterHook, BeforeHook, Hook } from "@thallesp/nestjs-better-auth";
import type { AuthHookContext } from "@thallesp/nestjs-better-auth";
import { getSessionFromCtx } from "better-auth/api";
import { z } from "zod";

import { MCP_SCOPES } from "@repo/auth/mcp";
import type { DatabaseInstance } from "@repo/database";
import { and, eq, oauthClients, oauthConsents, sql } from "@repo/database";

import { NotifyAppConnectionUseCase } from "../../application/use-cases/notify-app-connection/notify-app-connection";

const approval = z.object({ accept: z.literal(true), oauth_query: z.string() });
const removal = z.object({ id: z.string() });
const appPermissions = [MCP_SCOPES.read, MCP_SCOPES.write];
const appNameSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const maxAppNameGraphemes = 200;

function displayAppName(name: string | null): string | undefined {
  const trimmed = name?.trim();
  if (!trimmed) return;

  let graphemes = 0;
  for (const { index } of appNameSegmenter.segment(trimmed)) {
    if (graphemes === maxAppNameGraphemes) return `${trimmed.slice(0, index)}…`;
    graphemes += 1;
  }

  return trimmed;
}

interface ApprovalSnapshot {
  id: string;
  scopes: string[];
  updatedAt: Date;
  transactionId: string;
}

type ConnectionChange =
  | { type: "app_connected"; userId: string; clientId: string; previous?: ApprovalSnapshot }
  | { type: "app_disconnected"; userId: string; consentId: string; appName?: string };

@Hook()
@Injectable()
export class AppConnectionAuthHook {
  private readonly logger = new Logger(AppConnectionAuthHook.name);
  // Better Auth shares its request context between the before and after hooks.
  private readonly changes = new WeakMap<AuthHookContext["context"], ConnectionChange>();

  constructor(
    @Inject("DATABASE") private readonly database: DatabaseInstance,
    private readonly notifyAppConnection: NotifyAppConnectionUseCase,
  ) {}

  @BeforeHook("/oauth2/consent")
  async captureApproval(ctx: AuthHookContext) {
    try {
      const body = approval.safeParse(ctx.body).data;
      if (!body) return;
      const clientId = new URLSearchParams(body.oauth_query).get("client_id");
      if (!clientId) return;
      const session = await getSessionFromCtx(ctx);
      if (!session) return;

      const userId = session.user.id;
      this.changes.set(ctx.context, {
        type: "app_connected",
        userId,
        clientId,
        previous: await this.findApproval(userId, clientId),
      });
    } catch (error) {
      this.logFailure("app_connected", error);
    }
  }

  @BeforeHook("/oauth2/delete-consent")
  async captureRemoval(ctx: AuthHookContext) {
    try {
      const body = removal.safeParse(ctx.body).data;
      if (!body) return;
      const session = await getSessionFromCtx(ctx);
      if (!session) return;

      const userId = session.user.id;
      const approvals = await this.database
        .select({ consentId: oauthConsents.id, appName: oauthClients.name })
        .from(oauthConsents)
        .leftJoin(oauthClients, eq(oauthConsents.clientId, oauthClients.clientId))
        .where(and(eq(oauthConsents.id, body.id), eq(oauthConsents.userId, userId)));
      const saved = approvals.at(0);
      if (!saved) return;

      this.changes.set(ctx.context, {
        type: "app_disconnected",
        userId,
        consentId: saved.consentId,
        appName: displayAppName(saved.appName),
      });
    } catch (error) {
      this.logFailure("app_disconnected", error);
    }
  }

  @AfterHook("/oauth2/consent")
  async notifyAppConnected(ctx: AuthHookContext) {
    try {
      const change = this.changes.get(ctx.context);
      if (change?.type !== "app_connected") return;
      if ((await getSessionFromCtx(ctx))?.user.id !== change.userId) return;

      const saved = await this.findApproval(change.userId, change.clientId);
      if (!saved) return;
      const permissions = appPermissions.filter((scope) => saved.scopes.includes(scope));
      const previous = change.previous?.id === saved.id ? change.previous : undefined;
      if (previous && !permissions.some((scope) => !previous.scopes.includes(scope))) {
        return;
      }

      const connectedAt = saved.updatedAt.toISOString();
      // The timestamp disambiguates transaction IDs after wraparound.
      const priorVersion = previous
        ? `${previous.updatedAt.toISOString()}:${previous.transactionId}`
        : "first";
      await this.notifyAppConnection.execute(
        change.userId,
        {
          type: change.type,
          params: {
            appName: displayAppName(saved.appName),
            readAccess: permissions.includes(MCP_SCOPES.read) ? "true" : undefined,
            writeAccess: permissions.includes(MCP_SCOPES.write) ? "true" : undefined,
            connectedAt,
          },
        },
        `app-connected:${saved.id}:${permissions.join(",")}:${priorVersion}`,
      );
    } catch (error) {
      this.logFailure("app_connected", error);
    }
  }

  @AfterHook("/oauth2/delete-consent")
  async notifyAppDisconnected(ctx: AuthHookContext) {
    try {
      const change = this.changes.get(ctx.context);
      if (change?.type !== "app_disconnected") return;
      if ((await getSessionFromCtx(ctx))?.user.id !== change.userId) return;

      const remaining = await this.database
        .select({ id: oauthConsents.id })
        .from(oauthConsents)
        .where(
          and(eq(oauthConsents.id, change.consentId), eq(oauthConsents.userId, change.userId)),
        );
      if (remaining.length > 0) return;

      await this.notifyAppConnection.execute(
        change.userId,
        { type: change.type, params: { appName: change.appName } },
        `app-disconnected:${change.consentId}`,
      );
    } catch (error) {
      this.logFailure("app_disconnected", error);
    }
  }

  private async findApproval(userId: string, clientId: string) {
    const approvals = await this.database
      .select({
        id: oauthConsents.id,
        scopes: oauthConsents.scopes,
        updatedAt: oauthConsents.updatedAt,
        transactionId: sql<string>`${oauthConsents}.xmin::text`,
        appName: oauthClients.name,
      })
      .from(oauthConsents)
      .leftJoin(oauthClients, eq(oauthConsents.clientId, oauthClients.clientId))
      .where(and(eq(oauthConsents.clientId, clientId), eq(oauthConsents.userId, userId)));
    return approvals.at(0);
  }

  private logFailure(type: ConnectionChange["type"], error: unknown) {
    this.logger.warn({
      msg: "Failed to notify the owner about an app connection change",
      operation: "notify-app-connection",
      type,
      error,
    });
  }
}
