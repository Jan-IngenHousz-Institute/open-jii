import { Injectable, Logger } from "@nestjs/common";

import type { NotificationParams } from "@repo/api/domains/notification/notification.schema";
import { MCP_SCOPES } from "@repo/auth/mcp";
import type { OAuthApprovalWrite } from "@repo/auth/oauth-approval-write";

import type { Result } from "../../../../common/utils/fp-utils";
import { failure, success } from "../../../../common/utils/fp-utils";
import { NotificationDispatchService } from "../../../../notifications/application/services/notification-dispatch.service";
import { AppConnectionRepository } from "../../../core/repositories/app-connection.repository";

type AppConnectionNotice =
  | { type: "app_connected"; params: NotificationParams<"app_connected"> }
  | { type: "app_disconnected"; params: NotificationParams<"app_disconnected"> };

export interface AppRemoval {
  userId: string;
  consentId: string;
  appName: string | null;
}

type AppConnectionEvent = { sessionUserId: string } & (
  | { kind: "approved"; write: OAuthApprovalWrite }
  | { kind: "removed"; removal: AppRemoval }
);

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

@Injectable()
export class NotifyAppConnectionUseCase {
  private readonly logger = new Logger(NotifyAppConnectionUseCase.name);

  constructor(
    private readonly approvals: AppConnectionRepository,
    private readonly notifications: NotificationDispatchService,
  ) {}

  async captureRemoval(userId: string, consentId: string): Promise<AppRemoval | undefined> {
    const approval = await this.approvals.findOwnedApproval(userId, consentId);
    if (approval) return { ...approval, userId };
  }

  async execute(event: AppConnectionEvent): Promise<Result<void>> {
    if (event.kind === "approved") {
      const { write, sessionUserId } = event;
      if (sessionUserId !== write.userId) return success(undefined);

      const canRead = write.scopesAfter.includes(MCP_SCOPES.read);
      if (!write.created && (!canRead || write.scopesBefore.includes(MCP_SCOPES.read))) {
        return success(undefined);
      }

      const appName = await this.approvals.findAppName(write.clientId);
      return this.send(
        write.userId,
        {
          type: "app_connected",
          params: {
            appName: displayAppName(appName),
            readAccess: canRead ? "true" : undefined,
            connectedAt: write.savedAt.toISOString(),
          },
        },
        `app-connected:${write.approvalId}:${write.writeId}`,
      );
    }

    const { userId, consentId, appName } = event.removal;
    if (
      event.sessionUserId !== userId ||
      (await this.approvals.hasOwnedApproval(userId, consentId))
    ) {
      return success(undefined);
    }

    return this.send(
      userId,
      { type: "app_disconnected", params: { appName: displayAppName(appName) } },
      `app-disconnected:${consentId}`,
    );
  }

  private async send(
    userId: string,
    notice: AppConnectionNotice,
    dedupeKey: string,
  ): Promise<Result<void>> {
    const dispatched = await this.notifications.dispatch({
      ...notice,
      recipientIds: [userId],
      actorId: null,
      dedupeKey,
    });

    if (dispatched.isFailure()) {
      this.logger.error({
        msg: "Failed to notify the owner about an app connection change",
        operation: "notify-app-connection",
        type: notice.type,
        userId,
        error: dispatched.error,
      });
      return failure(dispatched.error);
    }
    return success(undefined);
  }
}
