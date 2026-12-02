import { Inject, Injectable, Logger } from "@nestjs/common";
import { AfterHook, BeforeHook, Hook } from "@thallesp/nestjs-better-auth";
import type { AuthHookContext } from "@thallesp/nestjs-better-auth";
import { APIError, getSessionFromCtx } from "better-auth/api";
import { z } from "zod";

import { MCP_SCOPES } from "@repo/auth/mcp";
import { getAuthRedirectUrl } from "@repo/auth/redirects";
import type { DatabaseInstance } from "@repo/database";
import { and, eq, oauthClients, oauthConsents } from "@repo/database";

import { NotifyAppConnectionUseCase } from "../../application/use-cases/notify-app-connection/notify-app-connection";

const approval = z.object({ accept: z.literal(true), oauth_query: z.string() });
const removal = z.object({ id: z.uuid() });
const appPermissions = Object.values(MCP_SCOPES);

function displayAppName(name: string | null): string | undefined {
  const trimmed = name?.trim();
  if (!trimmed) return;
  return trimmed;
}

type ConnectionChange =
  | { type: "app_connected"; userId: string; clientId: string; previousScopes?: string[] }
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
      const saved = await this.findApproval(userId, clientId);
      this.changes.set(ctx.context, {
        type: "app_connected",
        userId,
        clientId,
        previousScopes: saved?.scopes,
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
      const returned: unknown = ctx.context.returned;
      if (change?.type !== "app_connected" || returned instanceof APIError) return;

      const redirect = getAuthRedirectUrl(returned);
      if (!redirect) return;
      const { searchParams } = new URL(redirect);
      if (searchParams.has("error") || !searchParams.get("code")) return;
      if ((await getSessionFromCtx(ctx))?.user.id !== change.userId) return;

      const saved = await this.findApproval(change.userId, change.clientId);
      if (!saved) return;
      const previousScopes = change.previousScopes;
      if (
        previousScopes &&
        !appPermissions.some(
          (scope) => saved.scopes.includes(scope) && !previousScopes.includes(scope),
        )
      ) {
        return;
      }

      await this.notifyAppConnection.execute(
        change.userId,
        {
          type: change.type,
          params: {
            appName: displayAppName(saved.appName),
            readAccess: saved.scopes.includes(MCP_SCOPES.read) ? "true" : undefined,
            writeAccess: saved.scopes.includes(MCP_SCOPES.write) ? "true" : undefined,
            connectedAt: saved.updatedAt.toISOString(),
          },
        },
        previousScopes ? undefined : `app-connected:${saved.id}`,
      );
    } catch (error) {
      this.logFailure("app_connected", error);
    }
  }

  @AfterHook("/oauth2/delete-consent")
  async notifyAppDisconnected(ctx: AuthHookContext) {
    try {
      const change = this.changes.get(ctx.context);
      const returned: unknown = ctx.context.returned;
      if (change?.type !== "app_disconnected" || returned !== undefined) return;
      if ((await getSessionFromCtx(ctx))?.user.id !== change.userId) return;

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
