"use client";

import type { GoesBack } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import { getSensorFamilyLabel } from "@/util/sensor-family";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";

import { DeviceRow } from "../device-row";
import type { FlashEligibility } from "./group-bench-flash-eligibility";
import { GroupBenchMemberReason } from "./group-bench-member-reason";

interface GroupBenchCredentialsMemberRowProps {
  member: IotDeviceGroupMember;
  label: string;
  eligibility: FlashEligibility;
  /** Asks the platform again for this person's access to the device. */
  onRetryAccess: () => void;
  /** The member keeps its running release, and its unit named none. */
  cannotKeepRelease: boolean;
  /** Set when the run takes the unit back to an older release. */
  goesBack: GoesBack | undefined;
  /** How many experiments besides the picked one the device is bound to. */
  otherExperimentCount: number;
}

/** A member on this computer, whether Credentials reaches it, and what to know before it does. */
export function GroupBenchCredentialsMemberRow({
  member,
  label,
  eligibility,
  onRetryAccess,
  cannotKeepRelease,
  goesBack,
  otherExperimentCount,
}: GroupBenchCredentialsMemberRowProps) {
  const { t } = useTranslation("iot");
  const isEligible = eligibility.kind === "eligible";
  const isBoundElsewhere = isEligible && otherExperimentCount > 0;
  const isSkipped = isEligible && cannotKeepRelease;

  function badgeText() {
    if (eligibility.kind === "eligible") {
      return isSkipped
        ? t("iot.groups.bench.credentials.notWritten")
        : t("iot.groups.bench.credentials.reaches");
    }
    return eligibility.reason === "readingAccess"
      ? t("iot.groups.bench.flash.checking")
      : t("iot.groups.bench.credentials.notWritten");
  }

  function reasonText() {
    if (eligibility.kind === "eligible") {
      return isSkipped
        ? t("iot.devices.firmware.flash.ambyte.writeSettingsNeedsVersion")
        : undefined;
    }
    return eligibility.reason === "mayNotFlash"
      ? t("iot.groups.bench.credentials.mayNotWrite", { name: label })
      : t(`iot.groups.bench.flash.ineligible.${eligibility.reason}`, {
          productName: getSensorFamilyLabel(member.deviceType),
        });
  }

  const reason = reasonText();
  const isAccessNotRead =
    eligibility.kind === "ineligible" && eligibility.reason === "accessNotRead";

  return (
    <li>
      <DeviceRow
        device={{ ...member, id: member.deviceId }}
        trailing={
          <Badge
            variant={isEligible && !isSkipped ? "secondary" : "outline"}
            className="font-normal"
          >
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
      {isBoundElsewhere && (
        <p className="text-muted-foreground px-3 pb-2.5 text-xs">
          {t("iot.groups.bench.credentials.boundElsewhere", { count: otherExperimentCount })}
        </p>
      )}
    </li>
  );
}
