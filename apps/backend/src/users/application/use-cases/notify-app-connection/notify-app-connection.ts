import { Injectable, Logger } from "@nestjs/common";

import type { NotificationParams } from "@repo/api/domains/notification/notification.schema";

import { NotificationDispatchService } from "../../../../notifications/application/services/notification-dispatch.service";

type AppConnectionNotice =
  | { type: "app_connected"; params: NotificationParams<"app_connected"> }
  | { type: "app_disconnected"; params: NotificationParams<"app_disconnected"> };

@Injectable()
export class NotifyAppConnectionUseCase {
  private readonly logger = new Logger(NotifyAppConnectionUseCase.name);

  constructor(private readonly notifications: NotificationDispatchService) {}

  async execute(userId: string, notice: AppConnectionNotice, dedupeKey?: string): Promise<void> {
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
    }
  }
}
