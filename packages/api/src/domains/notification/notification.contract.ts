import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { excludedFromBasicReads } from "../../shared/disclosure.ts";
import {
  zEmailPreferenceByTokenResponse,
  zEmailPreferenceTokenParams,
  zListNotificationsQuery,
  zMarkNotificationsReadBody,
  zMarkNotificationsReadResponse,
  zNotificationList,
  zNotificationPreferences,
  zUnreadNotificationCount,
  zUpdateNotificationPreferenceBody,
} from "./notification.schema.ts";

export const notificationContract = {
  listNotifications: excludedFromBasicReads("account")
    .meta(openapi({ method: "GET", path: "/api/v1/notifications", successStatus: 200 }))
    .input(zListNotificationsQuery)
    .output(zNotificationList),
  getUnreadNotificationCount: excludedFromBasicReads("account")
    .meta(
      openapi({ method: "GET", path: "/api/v1/notifications/unread-count", successStatus: 200 }),
    )
    .output(zUnreadNotificationCount),
  markNotificationsRead: oc
    .meta(openapi({ method: "POST", path: "/api/v1/notifications/read", successStatus: 200 }))
    .input(zMarkNotificationsReadBody)
    .output(zMarkNotificationsReadResponse),
  markAllNotificationsRead: oc
    .meta(openapi({ method: "POST", path: "/api/v1/notifications/read-all", successStatus: 200 }))
    .output(zMarkNotificationsReadResponse),
  getNotificationPreferences: excludedFromBasicReads("account")
    .meta(openapi({ method: "GET", path: "/api/v1/notifications/preferences", successStatus: 200 }))
    .output(zNotificationPreferences),
  updateNotificationPreference: oc
    .meta(openapi({ method: "PUT", path: "/api/v1/notifications/preferences", successStatus: 200 }))
    .input(zUpdateNotificationPreferenceBody)
    .output(zNotificationPreferences),
  unsubscribeEmailByToken: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/notifications/email/unsubscribe/{token}",
        successStatus: 200,
      }),
    )
    .input(zEmailPreferenceTokenParams)
    .output(zEmailPreferenceByTokenResponse),
  resubscribeEmailByToken: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/notifications/email/resubscribe/{token}",
        successStatus: 200,
      }),
    )
    .input(zEmailPreferenceTokenParams)
    .output(zEmailPreferenceByTokenResponse),
};
