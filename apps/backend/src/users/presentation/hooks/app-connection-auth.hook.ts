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
    try {
      const body = removal.safeParse(ctx.body).data;
      if (!body) return;
      const session = await getSessionFromCtx(ctx);
      if (!session) return;

      const change = await this.notifyAppConnection.captureRemoval(session.user.id, body.id);
      if (change) this.removals.set(ctx.context, change);
    } catch (error) {
      this.logFailure("app_disconnected", error);
    }
  }

  @AfterHook("/oauth2/consent")
  async notifyAppConnected(ctx: AuthHookContext) {
    try {
      const write = await readOAuthApprovalWrite();
      if (!write) return;
      const session = await getSessionFromCtx(ctx);
      if (session) {
        await this.notifyAppConnection.execute({
          kind: "approved",
          sessionUserId: session.user.id,
          write,
        });
      }
    } catch (error) {
      this.logFailure("app_connected", error);
    }
  }

  @AfterHook("/oauth2/delete-consent")
  async notifyAppDisconnected(ctx: AuthHookContext) {
    try {
      const change = this.removals.get(ctx.context);
      if (!change) return;
      const session = await getSessionFromCtx(ctx);
      if (session) {
        await this.notifyAppConnection.execute({
          kind: "removed",
          sessionUserId: session.user.id,
          removal: change,
        });
      }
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
