"use client";

import { getSensorFamilyLabel } from "@/util/sensor-family";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";

import { DeviceRow } from "../device-row";
import type { FlashEligibility } from "./group-bench-flash-eligibility";

interface GroupBenchFlashMemberRowProps {
  member: IotDeviceGroupMember;
  label: string;
  eligibility: FlashEligibility;
}

/** A member on this computer, and whether Flash reaches it or why not. */
export function GroupBenchFlashMemberRow({
  member,
  label,
  eligibility,
}: GroupBenchFlashMemberRowProps) {
  const { t } = useTranslation("iot");

  function reasonText() {
    if (eligibility.kind === "eligible") {
      return t("iot.groups.bench.flash.reaches");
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

  return (
    <li>
      <DeviceRow
        device={{ ...member, id: member.deviceId }}
        trailing={
          <Badge
            variant={eligibility.kind === "eligible" ? "secondary" : "outline"}
            className="max-w-xs whitespace-normal text-left font-normal"
          >
            {reasonText()}
          </Badge>
        }
      />
    </li>
  );
}
