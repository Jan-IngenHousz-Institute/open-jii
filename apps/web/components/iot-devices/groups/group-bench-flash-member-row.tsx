"use client";

import type { GoesBack } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import { getSensorFamilyLabel } from "@/util/sensor-family";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";

import { DeviceRow } from "../device-row";
import type { FlashEligibility } from "./group-bench-flash-eligibility";
import { GroupBenchMemberReason } from "./group-bench-member-reason";

interface GroupBenchFlashMemberRowProps {
  member: IotDeviceGroupMember;
  label: string;
  eligibility: FlashEligibility;
  /** Asks the platform again for this person's access to the device. */
  onRetryAccess: () => void;
  /** Set when the run takes the unit back to an older release. */
  goesBack: GoesBack | undefined;
}

/**
 * A member on this computer, and whether Flash reaches it. The badge stays short so a narrow
 * row keeps the device's name; why Flash leaves a member out reads on a line under it.
 */
export function GroupBenchFlashMemberRow({
  member,
  label,
  eligibility,
  onRetryAccess,
  goesBack,
}: GroupBenchFlashMemberRowProps) {
  const { t } = useTranslation("iot");
  const isEligible = eligibility.kind === "eligible";

  function badgeText() {
    if (eligibility.kind === "eligible") {
      return t("iot.groups.bench.flash.reaches");
    }
    return eligibility.reason === "readingAccess"
      ? t("iot.groups.bench.flash.checking")
      : t("iot.groups.bench.flash.notFlashed");
  }

  function reasonText() {
    if (eligibility.kind === "eligible") {
      return undefined;
    }

    switch (eligibility.reason) {
      case "mayNotFlash":
        return t("iot.devices.flashUnit.mayNotFlash", { name: label });
      case "notSwitchedOn":
        return t("iot.groups.bench.flash.ineligible.notSwitchedOn", {
          productName: getSensorFamilyLabel(member.deviceType),
        });
      default:
        return t(`iot.groups.bench.flash.ineligible.${eligibility.reason}`);
    }
  }

  const reason = reasonText();
  const isAccessNotRead =
    eligibility.kind === "ineligible" && eligibility.reason === "accessNotRead";

  return (
    <li>
      <DeviceRow
        device={{ ...member, id: member.deviceId }}
        trailing={
          <Badge variant={isEligible ? "secondary" : "outline"} className="font-normal">
            {badgeText()}
          </Badge>
        }
      />
      {reason !== undefined && (
        <GroupBenchMemberReason
          text={reason}
          onRetry={isAccessNotRead ? onRetryAccess : undefined}
        />
      )}
      {goesBack !== undefined && (
        <p className="text-muted-foreground px-3 pb-2.5 text-xs">
          {t("iot.groups.bench.flash.goesBack", { ...goesBack })}
        </p>
      )}
    </li>
  );
}
