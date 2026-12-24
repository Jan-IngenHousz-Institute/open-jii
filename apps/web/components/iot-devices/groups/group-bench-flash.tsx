"use client";

import { GroupBenchFlashRun } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type { BenchHandOver } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type { GroupBenchFlashControls } from "@/hooks/iot/useGroupBenchFlash/useGroupBenchFlash";
import { useGroupBenchMembers } from "@/hooks/iot/useGroupBenchMembers/useGroupBenchMembers";
import type { BenchUnit } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { Zap } from "lucide-react";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { useTranslation } from "@repo/i18n";

import { GroupBenchActionCard } from "./group-bench-action-card";
import type { GroupBenchAction } from "./group-bench-action-card";
import { GroupBenchDevicesCard } from "./group-bench-devices-card";
import { flashEligibility } from "./group-bench-flash-eligibility";
import { GroupBenchFlashMemberRow } from "./group-bench-flash-member-row";
import { GroupBenchReleasesCard } from "./group-bench-releases-card";
import { GroupBenchResultsCard } from "./group-bench-results-card";

interface GroupBenchFlashProps {
  groupId: string;
  members: IotDeviceGroupMember[];
  /** The unit each member is on this computer through. */
  unitByMember: ReadonlyMap<string, BenchUnit>;
  bench: BenchHandOver;
  /** Held by the tab, so its own buttons can wait while a run holds ports. */
  flash: GroupBenchFlashControls;
  onActionChange: (action: GroupBenchAction) => void;
}

/**
 * The Bench tab's action area: Flash over the members on this computer, with one release per
 * family, each member's reason when Flash does not reach it, and each member's own outcome.
 */
export function GroupBenchFlash({
  groupId,
  members,
  unitByMember,
  bench,
  flash,
  onActionChange,
}: GroupBenchFlashProps) {
  const { t } = useTranslation("iot");
  const {
    listed,
    labels,
    eligibilityById,
    families,
    runMembers,
    canStart,
    pickRelease,
    retryReleases,
    retryAccess,
  } = useGroupBenchMembers({
    members,
    unitByMember,
    rows: flash.rows,
    eligibilityOf: flashEligibility,
    withoutRelease: { kind: "none" },
  });
  const isRunning = flash.isRunning;

  const turnById = new Map(
    runMembers.map((member) => [member.deviceId, GroupBenchFlashRun.flashTurnOf(member)]),
  );

  function handleStart() {
    void flash.start(runMembers, bench, { kind: "flash" });
  }

  function handleChooseAgain() {
    void flash.chooseAgain();
  }

  function renderMemberRow(member: IotDeviceGroupMember) {
    const eligibility = eligibilityById.get(member.deviceId);
    const turn = turnById.get(member.deviceId);
    return (
      eligibility !== undefined && (
        <GroupBenchFlashMemberRow
          key={member.deviceId}
          member={member}
          label={labels.get(member.deviceId) ?? member.serialNumber}
          eligibility={eligibility}
          onRetryAccess={() => retryAccess(member.deviceId)}
          goesBack={turn?.kind === "write" ? turn.goesBack : undefined}
        />
      )
    );
  }

  return (
    <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="space-y-6">
        <GroupBenchActionCard action="flash" disabled={isRunning} onActionChange={onActionChange} />
        <GroupBenchReleasesCard
          description={t("iot.groups.bench.flash.releasesDescription")}
          emptyText={t("iot.groups.bench.flash.releasesEmpty")}
          families={families}
          keepsRunning={false}
          disabled={isRunning}
          onPick={pickRelease}
          onRetry={retryReleases}
        />
        <GroupBenchDevicesCard
          description={t("iot.groups.bench.flash.devicesDescription")}
          listed={listed}
          renderMember={renderMemberRow}
          flash={flash}
          startLabel={t("iot.groups.bench.flash.start", { count: runMembers.length })}
          startIcon={Zap}
          canStart={canStart}
          onStart={handleStart}
        />
      </div>

      <GroupBenchResultsCard
        action="flash"
        groupId={groupId}
        members={members}
        rows={flash.rows}
        runAction={flash.runAction}
        isRunning={isRunning}
        labelByDeviceId={labels}
        onChooseAgain={handleChooseAgain}
      />
    </div>
  );
}
