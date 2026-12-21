"use client";

import { ApiErrorDetail } from "@/components/shared/api-error-detail";
import { resolveDeviceLabel } from "@/util/device-presentation";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { Loader2 } from "lucide-react";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";

import { GroupBenchOutsideUnit } from "./group-bench-outside-unit";
import { GroupBenchPickDevice } from "./group-bench-pick-device";
import type { BenchCandidate } from "./group-bench-pick-device";
import type { BenchUnitMatch, BenchUnitStanding } from "./group-bench-roster";

export type UnmatchedStanding = BenchUnitStanding & {
  match: Exclude<BenchUnitMatch, { kind: "member" }>;
};

interface GroupBenchUnitRowProps {
  standing: UnmatchedStanding;
  groupId: string;
  organizationId: string | undefined;
  onMatched: (unitId: string, deviceId: string) => void;
}

/** A unit on this computer that counts as no member yet, with what the operator can do about it. */
export function GroupBenchUnitRow({
  standing,
  groupId,
  organizationId,
  onMatched,
}: GroupBenchUnitRowProps) {
  const { t } = useTranslation("iot");
  const { unit, match } = standing;
  const state = unit.state;
  // What the unit said about itself, shown as it said it.
  const reported =
    state.kind === "connected"
      ? [state.identity.name, state.serial].filter((part) => part !== undefined).join(" · ")
      : "";
  const hasReported = reported !== "";
  const familyLabel = state.kind === "connected" ? getSensorFamilyLabel(state.family) : undefined;

  function candidateOf(member: IotDeviceGroupMember): BenchCandidate {
    return {
      id: member.deviceId,
      label: resolveDeviceLabel(member, t),
      serialNumber: member.serialNumber,
    };
  }

  function confirmMember(deviceId: string) {
    onMatched(unit.id, deviceId);
  }

  function renderStanding() {
    switch (match.kind) {
      case "identifying":
        return (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t("iot.groups.bench.unit.identifying")}
          </p>
        );
      case "failed":
        return (
          <p role="alert" className="text-destructive text-sm">
            {t(`iot.groups.bench.unit.failed.${match.reason}`)}
            {match.reason === "openFailed" && (
              <ApiErrorDetail error={{ kind: "message", text: match.message }} />
            )}
          </p>
        );
      case "noSerial":
        return <p className="text-sm">{t("iot.groups.bench.unit.noSerial")}</p>;
      case "duplicate":
        return (
          <p role="alert" className="text-destructive text-sm">
            {t("iot.groups.bench.unit.duplicate", { serial: match.serial })}
          </p>
        );
      case "fits":
        return (
          <GroupBenchPickDevice
            key={match.fits.map((member) => member.deviceId).join("|")}
            unitId={unit.id}
            reported={match.reported}
            candidates={match.fits.map(candidateOf)}
            actionLabel={t("iot.groups.bench.unit.confirm")}
            onPick={confirmMember}
          />
        );
      case "outside":
        return (
          <GroupBenchOutsideUnit
            unitId={unit.id}
            family={match.family}
            serial={match.serial}
            groupId={groupId}
            organizationId={organizationId}
            onMatched={onMatched}
          />
        );
    }
  }

  return (
    <li className="space-y-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="font-normal">
          {t(`iot.groups.bench.link.${unit.link}`)}
        </Badge>
        {familyLabel !== undefined && (
          <span className="text-muted-foreground text-xs">{familyLabel}</span>
        )}
        {hasReported && (
          <span className="text-xs">
            <span className="text-muted-foreground">{t("iot.groups.bench.unit.fromDevice")} </span>
            <span className="font-mono">{reported}</span>
          </span>
        )}
      </div>
      {renderStanding()}
    </li>
  );
}
