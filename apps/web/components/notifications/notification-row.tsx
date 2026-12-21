"use client";

import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { personName } from "@/components/people/person-name";
import { LocalTime } from "@/components/shared/local-time";
import { useLocale } from "@/hooks/useLocale";
import {
  ArrowRightLeft,
  Bell,
  BookOpen,
  Building2,
  CircleCheck,
  CircleX,
  Database,
  Fingerprint,
  FolderInput,
  Gauge,
  Globe,
  KeyRound,
  Mail,
  Plug,
  Unplug,
  QrCode,
  Trash2,
  Upload,
  UserCheck,
  UserCog,
  UserMinus,
  UserPlus,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { oauthPermissions } from "@repo/api/domains/notification/app-connection-permissions";
import type {
  Notification,
  NotificationResourceType,
  NotificationType,
} from "@repo/api/domains/notification/notification.schema";
import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

type NotificationResource = Notification["resource"];

const TYPE_ICON: Record<NotificationType, LucideIcon> = {
  experiment_join_request_received: UserPlus,
  organization_join_request_received: UserPlus,
  organization_invitation_received: Building2,
  experiment_join_request_approved: CircleCheck,
  experiment_join_request_rejected: CircleX,
  organization_join_request_approved: CircleCheck,
  organization_join_request_rejected: CircleX,
  organization_invitation_accepted: UserCheck,
  organization_role_changed: UserCog,
  organization_membership_removed: UserMinus,
  experiment_invitation_accepted: UserCheck,
  experiment_joined_with_code: QrCode,
  resource_member_left: UserMinus,
  resource_access_granted: KeyRound,
  resource_access_changed: UserCog,
  resource_access_revoked: UserMinus,
  experiment_made_public: Globe,
  resource_deleted: Trash2,
  resource_moved_organization: FolderInput,
  workbook_version_published: BookOpen,
  calibration_run_awaiting_approval: Gauge,
  calibration_run_approved: CircleCheck,
  calibration_run_rejected: CircleX,
  project_transfer_requested: ArrowRightLeft,
  project_transfer_completed: ArrowRightLeft,
  data_export_completed: Database,
  data_export_failed: Database,
  data_upload_completed: Upload,
  data_upload_failed: Upload,
  api_key_created: KeyRound,
  passkey_added: Fingerprint,
  email_address_changed: Mail,
  app_connected: Plug,
  app_disconnected: Unplug,
};

const RESOURCE_SEGMENT: Record<NotificationResourceType, string> = {
  experiment: "experiments",
  macro: "macros",
  protocol: "protocols",
  workbook: "workbooks",
  device: "devices",
  device_group: "devices/groups",
  calibration_definition: "calibrations",
  organization: "organizations",
};

const resourcePage = (resource: NotificationResource) =>
  resource ? `${RESOURCE_SEGMENT[resource.type]}/${resource.id}` : null;

const resourceSubpage = (page: string) => (resource: NotificationResource) => {
  const base = resourcePage(resource);
  return base ? `${base}/${page}` : null;
};

const fixedPage = (path: string) => () => path;
const noPage = () => null;

/** Where a notification leads, relative to `/platform`. Null renders the row as plain text. */
const TYPE_PATH: Record<NotificationType, (resource: NotificationResource) => string | null> = {
  experiment_join_request_received: resourceSubpage("collaborators"),
  organization_join_request_received: resourceSubpage("members"),
  organization_invitation_received: fixedPage("account/invitations"),
  experiment_join_request_approved: resourcePage,
  // A declined request leaves nothing the requester may open.
  experiment_join_request_rejected: noPage,
  organization_join_request_approved: resourcePage,
  organization_join_request_rejected: noPage,
  organization_invitation_accepted: resourceSubpage("members"),
  organization_role_changed: resourcePage,
  organization_membership_removed: noPage,
  experiment_invitation_accepted: resourceSubpage("collaborators"),
  experiment_joined_with_code: resourceSubpage("collaborators"),
  resource_member_left: resourceSubpage("collaborators"),
  resource_access_granted: resourcePage,
  resource_access_changed: resourcePage,
  resource_access_revoked: noPage,
  experiment_made_public: resourcePage,
  resource_deleted: noPage,
  resource_moved_organization: resourcePage,
  workbook_version_published: resourceSubpage("design"),
  calibration_run_awaiting_approval: resourceSubpage("calibration"),
  calibration_run_approved: resourceSubpage("calibration"),
  calibration_run_rejected: resourceSubpage("calibration"),
  project_transfer_requested: fixedPage("transfer-request/history"),
  project_transfer_completed: resourcePage,
  data_export_completed: resourceSubpage("data"),
  data_export_failed: resourceSubpage("data"),
  data_upload_completed: resourceSubpage("data"),
  data_upload_failed: resourceSubpage("data"),
  api_key_created: fixedPage("account/api-keys"),
  passkey_added: fixedPage("account/security"),
  email_address_changed: fixedPage("account/security"),
  app_connected: fixedPage("account/security"),
  app_disconnected: fixedPage("account/security"),
};

/**
 * A move into a personal workspace, a role change and an upload that left files out each
 * carry their own copy.
 */
const copyContext = (notification: Notification): string | undefined => {
  if (notification.type === "organization_role_changed") return notification.params.role;
  if (notification.type === "passkey_added" && !notification.params.passkeyName) return "unnamed";
  if (
    notification.type === "calibration_run_awaiting_approval" &&
    !notification.params.definitionName
  ) {
    return "unnamed";
  }
  if (notification.type === "data_upload_completed" && notification.params.skippedCount) {
    return "skipped";
  }
  return notification.params.organizationKind === "personal" ? "personal" : undefined;
};

/** The left-out count picks the plural of the upload's `skipped` copy. */
const pluralCount = (notification: Notification): { count: number } | undefined =>
  notification.type === "data_upload_completed" && notification.params.skippedCount
    ? { count: Number(notification.params.skippedCount) }
    : undefined;

interface NotificationRowProps {
  notification: Notification;
  onOpen: (notification: Notification) => void;
  /** The bell and the page list rows edge to edge; the home's side column sets the icon in a disc. */
  layout?: "feed" | "rail";
}

export function NotificationRow({ notification, onOpen, layout = "feed" }: NotificationRowProps) {
  const { t } = useTranslation("notifications");
  const { t: translateCommon } = useTranslation("common");
  const locale = useLocale();

  const type = Object.hasOwn(TYPE_ICON, notification.type) ? notification.type : null;
  const Icon = type ? TYPE_ICON[type] : Bell;
  const path = type ? TYPE_PATH[type](notification.resource) : null;
  const isUnread = notification.readAt === null;
  // `replace` keeps stored params apart from i18next's own options, so a future param
  // named `count` or `context` interpolates instead of changing how `t` behaves. The
  // options set on purpose are `context`, which picks a type's variant copy, and `count`,
  // set only for an upload that left files out, which picks that copy's plural.
  const isAppNotice = type === "app_connected" || type === "app_disconnected";
  const summary = type
    ? t(`types.${type}`, {
        replace: {
          ...notification.params,
          ...(isAppNotice && {
            appName: notification.params.appName || t("unnamedApp"),
          }),
          actor: personName({ displayName: notification.actor?.name }, t, { placement: "text" }),
        },
        context: copyContext(notification),
        ...pluralCount(notification),
      })
    : t("unknownNotification");
  const message =
    type === "app_connected"
      ? [
          summary,
          ...("grantedScopes" in notification.params
            ? oauthPermissions(
                notification.params.grantedScopes,
                notification.params.addedScopes,
              ).map(({ key, added }) => {
                const permission = translateCommon(`auth.consent.${key}`);
                return added
                  ? translateCommon("auth.consent.newPermission", { permission })
                  : permission;
              })
            : [
                ...(notification.params.readAccess === "true" ? [t("appPermissions.read")] : []),
                ...(notification.params.writeAccess === "true" ? [t("appPermissions.write")] : []),
              ]),
        ].join(". ")
      : summary;

  const handleOpen = () => onOpen(notification);
  const time = <LocalTime value={notification.createdAt} locale={locale} isRelative />;
  const isRail = layout === "rail";
  const wrapAppName = isAppNotice && "[overflow-wrap:anywhere]";
  const rowClass = isRail
    ? "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-hidden grid w-full grid-cols-[1.375rem_minmax(0,1fr)] items-start gap-2.5 rounded-sm py-2 text-left transition-colors"
    : "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-hidden flex w-full items-start gap-3 px-4 py-3 text-left transition-colors";

  const railContent = (
    <>
      <span
        aria-hidden="true"
        className="bg-secondary text-secondary-foreground grid size-[1.375rem] place-items-center rounded-full"
      >
        <Icon className="size-3" />
      </span>
      <div className="min-w-0">
        <p className={cn("text-sm", wrapAppName, !isUnread && "text-muted-foreground")}>
          {isUnread ? (
            <span
              aria-hidden="true"
              data-testid="notification-unread-dot"
              className="bg-primary mr-1.5 inline-block size-1.5 rounded-full align-middle"
            />
          ) : null}
          {message}
        </p>
        <p className="text-muted-foreground text-xs">{time}</p>
      </div>
    </>
  );

  const feedContent = (
    <>
      <span
        aria-hidden="true"
        data-testid={isUnread ? "notification-unread-dot" : undefined}
        className={cn("mt-1.5 size-2 shrink-0 rounded-full", isUnread && "bg-primary")}
      />
      <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p
          className={cn("text-sm", wrapAppName, isUnread ? "font-medium" : "text-muted-foreground")}
        >
          {message}
        </p>
        <p className="text-muted-foreground mt-0.5 text-xs">{time}</p>
      </div>
    </>
  );

  if (path) {
    return (
      <IntentLink href={`/${locale}/platform/${path}`} onClick={handleOpen} className={rowClass}>
        {isRail ? railContent : feedContent}
      </IntentLink>
    );
  }

  return (
    <button type="button" onClick={handleOpen} className={rowClass}>
      {isRail ? railContent : feedContent}
    </button>
  );
}
