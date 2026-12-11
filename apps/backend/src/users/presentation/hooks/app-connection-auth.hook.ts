import { Inject, Injectable, Logger } from "@nestjs/common";
import { AfterHook, BeforeHook, Hook } from "@thallesp/nestjs-better-auth";
import type { AuthHookContext } from "@thallesp/nestjs-better-auth";
import { getSessionFromCtx } from "better-auth/api";
import { z } from "zod";

import { MCP_SCOPES } from "@repo/auth/mcp";
import { readOAuthApprovalWrite } from "@repo/auth/oauth-approval-write";
import { oauthConsentId } from "@repo/auth/oauth-consent-storage";
import type { DatabaseInstance } from "@repo/database";
import { and, eq, oauthClients, oauthConsents } from "@repo/database";

import { NotifyAppConnectionUseCase } from "../../application/use-cases/notify-app-connection/notify-app-connection";

const removal = z.object({ id: oauthConsentId });
const appPermissions = [MCP_SCOPES.read, MCP_SCOPES.write];
const appNameSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const maxAppNameGraphemes = 200;

function displayAppName(name: string | null | undefined): string | undefined {
  const trimmed = name?.trim();
  if (!trimmed) return;

  let graphemes = 0;
  for (const { index } of appNameSegmenter.segment(trimmed)) {
    if (graphemes === maxAppNameGraphemes) return `${trimmed.slice(0, index)}…`;
    graphemes += 1;
  }

  return trimmed;
}

interface AppRemoval {
  userId: string;
  consentId: string;
  appName?: string;
}

@Hook()
@Injectable()
export class AppConnectionAuthHook {
  private readonly logger = new Logger(AppConnectionAuthHook.name);
  // Better Auth shares its request context between the before and after hooks.
  private readonly removals = new WeakMap<AuthHookContext["context"], AppRemoval>();

  constructor(
    @Inject("DATABASE") private readonly database: DatabaseInstance,
    private readonly notifyAppConnection: NotifyAppConnectionUseCase,
  ) {}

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

      this.removals.set(ctx.context, {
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
      const write = await readOAuthApprovalWrite();
      if (!write) return;
      if ((await getSessionFromCtx(ctx))?.user.id !== write.userId) return;

      const permissions = appPermissions.filter((scope) => write.scopesAfter.includes(scope));
      if (!write.created && !permissions.some((scope) => !write.scopesBefore.includes(scope)))
        return;
      const apps = await this.database
        .select({ name: oauthClients.name })
        .from(oauthClients)
        .where(eq(oauthClients.clientId, write.clientId));
      await this.notifyAppConnection.execute(
        write.userId,
        {
          type: "app_connected",
          params: {
            appName: displayAppName(apps.at(0)?.name),
            readAccess: permissions.includes(MCP_SCOPES.read) ? "true" : undefined,
            writeAccess: permissions.includes(MCP_SCOPES.write) ? "true" : undefined,
            connectedAt: write.savedAt.toISOString(),
          },
        },
        `app-connected:${write.approvalId}:${write.writeId}`,
      );
    } catch (error) {
      this.logFailure("app_connected", error);
    }
  }

  @AfterHook("/oauth2/delete-consent")
  async notifyAppDisconnected(ctx: AuthHookContext) {
    try {
      const change = this.removals.get(ctx.context);
      if (!change) return;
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
        { type: "app_disconnected", params: { appName: change.appName } },
        `app-disconnected:${change.consentId}`,
      );
    } catch (error) {
      this.logFailure("app_disconnected", error);
    }
  }

  private logFailure(type: "app_connected" | "app_disconnected", error: unknown) {
    this.logger.warn({
      msg: "Failed to notify the owner about an app connection change",
      operation: "notify-app-connection",
      type,
      error,
    });
  }
}
