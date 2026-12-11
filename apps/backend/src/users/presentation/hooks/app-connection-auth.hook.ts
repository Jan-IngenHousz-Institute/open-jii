import { Injectable, Logger } from "@nestjs/common";
import { AfterHook, BeforeHook, Hook } from "@thallesp/nestjs-better-auth";
import type { AuthHookContext } from "@thallesp/nestjs-better-auth";
import { getSessionFromCtx } from "better-auth/api";
import { z } from "zod";

import { readOAuthApprovalWrite } from "@repo/auth/oauth-approval-write";
import { oauthConsentId } from "@repo/auth/oauth-consent-storage";

import type { AppRemoval } from "../../application/use-cases/notify-app-connection/notify-app-connection";
import { NotifyAppConnectionUseCase } from "../../application/use-cases/notify-app-connection/notify-app-connection";

const removal = z.object({ id: oauthConsentId });

@Hook()
@Injectable()
export class AppConnectionAuthHook {
  private readonly logger = new Logger(AppConnectionAuthHook.name);
  // Better Auth shares its request context between the before and after hooks.
  private readonly removals = new WeakMap<AuthHookContext["context"], AppRemoval>();

  constructor(private readonly notifyAppConnection: NotifyAppConnectionUseCase) {}

  @BeforeHook("/oauth2/delete-consent")
  async captureRemoval(ctx: AuthHookContext) {
    const body = removal.safeParse(ctx.body).data;
    if (!body) return;
    let userId: string | undefined;
    try {
      const session = await getSessionFromCtx(ctx);
      if (!session) return;

      userId = session.user.id;
      const change = await this.notifyAppConnection.captureRemoval(userId, body.id);
      if (change) this.removals.set(ctx.context, change);
    } catch {
      this.logFailure("app_disconnected", body.id, userId);
    }
  }

  @AfterHook("/oauth2/consent")
  async notifyAppConnected(ctx: AuthHookContext) {
    let consentId: string | undefined;
    let userId: string | undefined;
    try {
      const write = await readOAuthApprovalWrite();
      if (!write) return;
      consentId = write.approvalId;
      userId = write.userId;
      const session = await getSessionFromCtx(ctx);
      if (session) {
        await this.notifyAppConnection.execute({
          kind: "approved",
          sessionUserId: session.user.id,
          write,
        });
      }
    } catch {
      this.logFailure("app_connected", consentId, userId);
    }
  }

  @AfterHook("/oauth2/delete-consent")
  async notifyAppDisconnected(ctx: AuthHookContext) {
    const change = this.removals.get(ctx.context);
    if (!change) return;
    try {
      const session = await getSessionFromCtx(ctx);
      if (session) {
        await this.notifyAppConnection.execute({
          kind: "removed",
          sessionUserId: session.user.id,
          removal: change,
        });
      }
    } catch {
      this.logFailure("app_disconnected", change.consentId, change.userId);
    }
  }

  private logFailure(
    type: "app_connected" | "app_disconnected",
    consentId?: string,
    userId?: string,
  ) {
    this.logger.error({
      msg: "Failed to notify the owner about an app connection change",
      operation: "notify-app-connection",
      type,
      consentId,
      userId,
    });
  }
}
