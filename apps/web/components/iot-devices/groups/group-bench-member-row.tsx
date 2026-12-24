"use client";

import type { BenchUnit } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { cn } from "@repo/ui/lib/utils";

import { DeviceRow } from "../device-row";

interface GroupBenchMemberRowProps {
  member: IotDeviceGroupMember;
  /** The unit this member is on this computer through, if any. */
  unit: BenchUnit | undefined;
}

/** A member is on this computer or not; broker presence is the other tabs' Connected. */
export function GroupBenchMemberRow({ member, unit }: GroupBenchMemberRowProps) {
  const { t } = useTranslation("iot");
  const isOnComputer = unit !== undefined;
  const isNotOnUnit = member.credentialsNotOnUnit;

  return (
    <li>
      <DeviceRow
        device={{ ...member, id: member.deviceId }}
        status={
          isOnComputer ? (
            <Badge variant="outline" className="font-normal">
              {t(`iot.groups.bench.link.${unit.link}`)}
            </Badge>
          ) : undefined
        }
        trailing={
          <Badge
            variant={isOnComputer ? "secondary" : "outline"}
            className={cn("font-normal", !isOnComputer && "text-muted-foreground")}
          >
            {isOnComputer ? t("iot.groups.bench.onComputer") : t("iot.groups.bench.notOnComputer")}
          </Badge>
        }
      />
      {isNotOnUnit && (
        <p className="text-status-stale-foreground px-3 pb-2.5 text-xs">
          {t("iot.devices.credentials.notOnUnit")}
        </p>
      )}
    </li>
  );
}
