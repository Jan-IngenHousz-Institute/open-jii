"use client";

import type { GroupFlashRows } from "@/hooks/iot/useGroupBenchFlash/useGroupBenchFlash";

import type { DeviceAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";

import type { GroupBenchAction } from "./group-bench-action-card";
import { GroupBenchFlashLatestRow } from "./group-bench-flash-latest-row";
import { GroupBenchFlashResultRow } from "./group-bench-flash-result-row";

interface GroupBenchFlashResultsProps {
  action: GroupBenchAction;
  members: IotDeviceGroupMember[];
  rows: GroupFlashRows;
  runAction: GroupBenchAction;
  latestByMember: ReadonlyMap<string, DeviceAction>;
  labelByDeviceId: ReadonlyMap<string, string>;
  onChooseAgain: () => void;
}

/**
 * One row per member in this visit's run, each with its own outcome. Without a run, as after a
 * reload, each member's latest flash or credentials write from the device action record.
 */
export function GroupBenchFlashResults({
  action,
  members,
  rows,
  runAction,
  latestByMember,
  labelByDeviceId,
  onChooseAgain,
}: GroupBenchFlashResultsProps) {
  const { t } = useTranslation("iot");
  const hasRun = rows.size > 0;
  const isCredentials = runAction === "credentials";
  const inRun = members.filter((member) => rows.has(member.deviceId));
  const withLatest = members.filter((member) => latestByMember.has(member.deviceId));

  function labelOf(member: IotDeviceGroupMember) {
    return labelByDeviceId.get(member.deviceId) ?? member.serialNumber;
  }

  // The record's mark, not the failed step: a refusal before anything was issued changes nothing.
  function isNotOnUnit(member: IotDeviceGroupMember) {
    return isCredentials && member.credentialsNotOnUnit;
  }

  function renderRunRow(member: IotDeviceGroupMember) {
    const row = rows.get(member.deviceId);
    return (
      row !== undefined && (
        <GroupBenchFlashResultRow
          key={member.deviceId}
          label={labelOf(member)}
          row={row}
          isNotOnUnit={isNotOnUnit(member)}
          onChooseAgain={onChooseAgain}
        />
      )
    );
  }

  function renderLatestRow(member: IotDeviceGroupMember) {
    const latest = latestByMember.get(member.deviceId);
    return (
      latest !== undefined && (
        <GroupBenchFlashLatestRow key={member.deviceId} label={labelOf(member)} action={latest} />
      )
    );
  }

  if (!hasRun && withLatest.length === 0) {
    return (
      <p className="text-muted-foreground text-xs">
        {t(`iot.groups.bench.${action}.resultsEmpty`)}
      </p>
    );
  }

  return (
    <ul
      aria-label={t("iot.groups.bench.flash.resultsTitle")}
      className="divide-y rounded-lg border px-3"
    >
      {hasRun ? inRun.map(renderRunRow) : withLatest.map(renderLatestRow)}
    </ul>
  );
}
