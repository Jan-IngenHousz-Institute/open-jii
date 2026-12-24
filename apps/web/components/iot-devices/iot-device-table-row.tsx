"use client";

import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { LocalTime } from "@/components/shared/local-time";
import { VisibilityBadge } from "@/components/visibility/visibility-badge";
import { useLocale } from "@/hooks/useLocale";
import {
  presentDevice,
  resolveDevicePrimaryLabel,
  resolveDeviceRoleLabels,
} from "@/util/device-presentation";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { Eye, KeyRound, MoreHorizontal, Rocket } from "lucide-react";
import { useRouter } from "next/navigation";

import type { IotDeviceWithConnectivity } from "@repo/api/domains/iot/iot.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";
import { TableCell, TableRow } from "@repo/ui/components/table";

import { useFormatLastSeen } from "./device-connectivity";
import { deviceNextAction } from "./device-next-action";
import { IotDeviceStatusBadge } from "./iot-device-status-badge";
import { IOT_DEVICE_TABLE_COLUMN_CLASS, createdColumnClass } from "./iot-device-table-columns";

interface IotDeviceTableRowProps {
  device: IotDeviceWithConnectivity;
  showOrganization?: boolean;
}

export function IotDeviceTableRow({ device, showOrganization = false }: IotDeviceTableRowProps) {
  const { t } = useTranslation("iot");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();
  const router = useRouter();

  const formatLastSeen = useFormatLastSeen();

  const viewHref = `/${locale}/platform/devices/${device.id}`;
  // Registry identity hierarchy: name, then canonical product name, then a
  // localized unknown-device fallback. The serial stays in its own column.
  const present = presentDevice({
    name: device.name,
    family: device.deviceType,
    id: device.serialNumber,
  });
  const displayName = resolveDevicePrimaryLabel(present, t);
  const roleLabels = resolveDeviceRoleLabels(present, t);
  const organizationName = device.organizationName ?? tCommon("organizations.picker.personal");

  // The menu's first entry is the computed next step, from the helper the
  // overview chip reads: phones and retired devices are waiting on nothing.
  const nextAction = deviceNextAction(device, device.boundExperimentCount);

  function renderNextActionItem() {
    if (nextAction === "issueCredentials") {
      return (
        <DropdownMenuItem asChild>
          <IntentLink href={`${viewHref}/credentials`}>
            <KeyRound className="mr-2 size-4" />
            {t("iot.devices.nextAction.issueCredentials")}
          </IntentLink>
        </DropdownMenuItem>
      );
    }

    if (nextAction === "onboard") {
      return (
        <DropdownMenuItem asChild>
          <IntentLink href={`${viewHref}/onboarding`}>
            <Rocket className="mr-2 size-4" />
            {t("iot.devices.nextAction.onboard")}
          </IntentLink>
        </DropdownMenuItem>
      );
    }

    return null;
  }

  // Delete is deliberately absent: the list payload carries no capabilities,
  // so a destructive action here could not be gated. It lives in the detail
  // page's danger zone, which can ask `canManage`.
  return (
    <TableRow
      className="bg-background hover:bg-muted/50 has-data-[state=open]:bg-muted/50 group cursor-pointer"
      onClick={() => router.push(viewHref)}
    >
      <TableCell
        className={`${IOT_DEVICE_TABLE_COLUMN_CLASS.name} min-w-0 overflow-hidden px-6 py-3`}
      >
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <IntentLink
              href={viewHref}
              title={displayName}
              onClick={(e) => e.stopPropagation()}
              className="focus-visible:ring-primary/40 focus-visible:outline-hidden text-foreground min-w-0 truncate text-[13px] font-semibold hover:underline focus-visible:ring-2"
            >
              {displayName}
            </IntentLink>
            {/* Only when private: "public" is the unremarkable default. */}
            <VisibilityBadge visibility={device.visibility} privateOnly className="shrink-0" />
          </div>
          {roleLabels.length > 0 && (
            <span
              title={roleLabels.join(" · ")}
              className="text-muted-foreground block truncate text-[11px]"
            >
              {roleLabels.join(" · ")}
            </span>
          )}
        </div>
      </TableCell>
      <TableCell
        className={`${IOT_DEVICE_TABLE_COLUMN_CLASS.status} min-w-0 overflow-hidden px-6 py-3`}
      >
        <IotDeviceStatusBadge
          status={device.status}
          deviceType={device.deviceType}
          boundExperimentCount={device.boundExperimentCount}
        />
      </TableCell>
      <TableCell
        className={`${IOT_DEVICE_TABLE_COLUMN_CLASS.type} text-muted-foreground min-w-0 truncate px-6 py-3 text-[13px]`}
      >
        {getSensorFamilyLabel(device.deviceType)}
      </TableCell>
      <TableCell
        title={device.serialNumber}
        className={`${IOT_DEVICE_TABLE_COLUMN_CLASS.serial} text-muted-foreground min-w-0 truncate px-6 py-3 font-mono text-xs`}
      >
        {device.serialNumber}
      </TableCell>
      <TableCell
        className={`${IOT_DEVICE_TABLE_COLUMN_CLASS.lastSeen} text-muted-foreground min-w-0 truncate px-6 py-3 text-[13px]`}
      >
        {formatLastSeen(device.connectivity)}
      </TableCell>
      {showOrganization && (
        <TableCell
          title={organizationName}
          className={`${IOT_DEVICE_TABLE_COLUMN_CLASS.organization} text-muted-foreground min-w-0 truncate px-6 py-3 text-[13px]`}
        >
          {organizationName}
        </TableCell>
      )}
      <TableCell
        className={`${createdColumnClass(showOrganization)} text-muted-foreground min-w-0 truncate px-6 py-3 text-[13px] tabular-nums`}
      >
        <LocalTime value={device.createdAt} locale="en-US" />
      </TableCell>
      <TableCell
        className={`${IOT_DEVICE_TABLE_COLUMN_CLASS.actions} px-3 py-3 text-right`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Persistently visible: no hover-only affordances anywhere in the domain. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("iot.devices.actions.more")}
              className="text-muted-foreground data-[state=open]:bg-accent size-8"
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {renderNextActionItem()}
            <DropdownMenuItem asChild>
              <IntentLink href={viewHref}>
                <Eye className="mr-2 size-4" />
                {t("iot.devices.actions.view")}
              </IntentLink>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
}
