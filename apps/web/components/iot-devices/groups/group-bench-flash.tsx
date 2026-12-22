"use client";

import type {
  BenchHandOver,
  GroupFlashMember,
  MemberRelease,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type { GroupBenchFlashControls } from "@/hooks/iot/useGroupBenchFlash/useGroupBenchFlash";
import { iotDeviceQuery } from "@/hooks/iot/useIotDevice/iot-device-query";
import type { BenchUnit } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { orpc } from "@/lib/orpc";
import { resolveDeviceLabel } from "@/util/device-presentation";
import { FLASHABLE_RELEASE } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { useQueries } from "@tanstack/react-query";
import { Loader2, Square, Zap } from "lucide-react";
import { useState } from "react";

import type { FlashAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { useTranslation } from "@repo/i18n";
import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/ui/components/card";
import { ToggleGroup, ToggleGroupItem } from "@repo/ui/components/toggle-group";

import { flashEligibility } from "./group-bench-flash-eligibility";
import type { FlashEligibility } from "./group-bench-flash-eligibility";
import { GroupBenchFlashMemberRow } from "./group-bench-flash-member-row";
import { GroupBenchFlashReleaseSelect } from "./group-bench-flash-release-select";
import { GroupBenchFlashResults } from "./group-bench-flash-results";

interface GroupBenchFlashProps {
  members: IotDeviceGroupMember[];
  /** The unit each member is on this computer through. */
  unitByMember: ReadonlyMap<string, BenchUnit>;
  bench: BenchHandOver;
  /** Held by the tab, so its own buttons can wait while a run holds ports. */
  flash: GroupBenchFlashControls;
}

function eligibleFamily(eligibility: FlashEligibility | undefined): BenchFlashFamily | undefined {
  return eligibility?.kind === "eligible" ? eligibility.family : undefined;
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

/**
 * The Bench tab's action area: Flash over the members on this computer, with one release per
 * family, each member's reason when Flash does not reach it, and each member's own outcome.
 */
export function GroupBenchFlash({ members, unitByMember, bench, flash }: GroupBenchFlashProps) {
  const { t } = useTranslation("iot");
  // Only the families the operator changed; the rest keep the newest stable release.
  const [picks, setPicks] = useState<ReadonlyMap<BenchFlashFamily, string | null>>(new Map());

  // A member keeps its place while its own connection is closed for the flash.
  const listed = members.filter(
    (member) => unitByMember.has(member.deviceId) || flash.rows.has(member.deviceId),
  );
  const devices = useQueries({
    queries: listed.map((member) => iotDeviceQuery(orpc, member.deviceId)),
  });
  const eligibilityById = new Map(
    listed.map((member, index) => [
      member.deviceId,
      flashEligibility(member.deviceType, devices.at(index)?.data?.capabilities),
    ]),
  );

  const families = [
    ...new Set(listed.map((member) => eligibleFamily(eligibilityById.get(member.deviceId)))),
  ].filter(isDefined);
  const releaseReads = useQueries({
    queries: families.map((family) =>
      orpc.iot.listIotFirmwareReleases.queryOptions({ input: { family } }),
    ),
  });
  const readByFamily = new Map(families.map((family, index) => [family, releaseReads.at(index)]));
  const flashableByFamily = new Map(
    families.map((family) => [
      family,
      readByFamily.get(family)?.data?.releases.filter(FLASHABLE_RELEASE[family]),
    ]),
  );
  // A start now would skip a family whose releases have not arrived as if none was picked.
  const isReadingReleases = releaseReads.some((read) => read.isPending);

  const latestReads = useQueries({
    queries: members.map((member) =>
      orpc.iot.listDeviceActions.queryOptions({
        input: { deviceId: member.deviceId, kind: "flash", page: 1 },
      }),
    ),
  });
  const latestByMember = new Map(
    members.flatMap((member, index): [string, FlashAction][] => {
      const latest = latestReads.at(index)?.data?.items.at(0);
      return latest?.kind === "flash" ? [[member.deviceId, latest]] : [];
    }),
  );

  const labels = new Map(members.map((member) => [member.deviceId, resolveDeviceLabel(member, t)]));

  function pickedRelease(family: BenchFlashFamily): FirmwareRelease | null {
    const flashable = flashableByFamily.get(family) ?? [];
    const tag = picks.has(family)
      ? (picks.get(family) ?? null)
      : (flashable.find((release) => !release.prerelease)?.version ?? null);
    return flashable.find((release) => release.version === tag) ?? null;
  }

  function memberRelease(family: BenchFlashFamily): MemberRelease {
    if (readByFamily.get(family)?.isError === true) {
      return { kind: "unread" };
    }

    const release = pickedRelease(family);
    return release === null ? { kind: "none" } : { kind: "picked", release };
  }

  const runMembers = listed.flatMap((member): GroupFlashMember[] => {
    const family = eligibleFamily(eligibilityById.get(member.deviceId));
    const unit = unitByMember.get(member.deviceId);
    if (family === undefined || unit?.state.kind !== "connected") {
      return [];
    }

    return [
      {
        deviceId: member.deviceId,
        serialNumber: member.serialNumber,
        family,
        unitId: unit.id,
        source: unit.source,
        release: memberRelease(family),
        reported: unit.state.identity.firmwareVersion,
      },
    ];
  });

  const hasListed = listed.length > 0;
  const hasFamilies = families.length > 0;
  const isRunning = flash.isRunning;
  const canStart = runMembers.length > 0 && !isRunning && !isReadingReleases;

  function handlePick(family: BenchFlashFamily, tag: string | null) {
    setPicks((previous) => new Map(previous).set(family, tag));
  }

  function handleStart() {
    void flash.start(runMembers, bench);
  }

  function handleChooseAgain() {
    void flash.chooseAgain();
  }

  function handleRetryReleases(family: BenchFlashFamily) {
    void readByFamily.get(family)?.refetch();
  }

  function renderReleaseSelect(family: BenchFlashFamily) {
    return (
      <GroupBenchFlashReleaseSelect
        key={family}
        family={family}
        releases={flashableByFamily.get(family)}
        isError={readByFamily.get(family)?.isError ?? false}
        picked={pickedRelease(family)?.version ?? null}
        disabled={isRunning}
        onPick={handlePick}
        onRetry={handleRetryReleases}
      />
    );
  }

  function renderMemberRow(member: IotDeviceGroupMember) {
    const eligibility = eligibilityById.get(member.deviceId);
    return (
      eligibility !== undefined && (
        <GroupBenchFlashMemberRow
          key={member.deviceId}
          member={member}
          label={labels.get(member.deviceId) ?? member.serialNumber}
          eligibility={eligibility}
        />
      )
    );
  }

  function renderRunButton() {
    if (!isRunning) {
      return (
        <Button onClick={handleStart} disabled={!canStart}>
          <Zap className="mr-2 size-4" aria-hidden />
          {t("iot.groups.bench.flash.start", { count: runMembers.length })}
        </Button>
      );
    }

    return (
      <Button variant="outline" onClick={flash.stop} disabled={flash.isStopping}>
        {flash.isStopping ? (
          <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
        ) : (
          <Square className="mr-2 size-4" aria-hidden />
        )}
        {flash.isStopping ? t("iot.groups.bench.flash.stopping") : t("iot.groups.bench.flash.stop")}
      </Button>
    );
  }

  return (
    <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="space-y-6">
        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-base">{t("iot.groups.bench.flash.actionTitle")}</CardTitle>
            <CardDescription>{t("iot.groups.bench.flash.actionDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <ToggleGroup
              type="single"
              size="sm"
              value="flash"
              className="bg-muted w-fit rounded-md p-0.5"
            >
              <ToggleGroupItem value="flash">
                {t("iot.groups.bench.flash.actionFlash")}
              </ToggleGroupItem>
            </ToggleGroup>
            <p className="text-muted-foreground text-xs">{t("iot.groups.bench.flash.flashHint")}</p>
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-base">{t("iot.groups.bench.flash.releasesTitle")}</CardTitle>
            <CardDescription>{t("iot.groups.bench.flash.releasesDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {hasFamilies ? (
              families.map(renderReleaseSelect)
            ) : (
              <p className="text-muted-foreground text-xs">
                {t("iot.groups.bench.flash.releasesEmpty")}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-base">{t("iot.groups.bench.flash.devicesTitle")}</CardTitle>
            <CardDescription>{t("iot.groups.bench.flash.devicesDescription")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {hasListed ? (
              <ul
                aria-label={t("iot.groups.bench.flash.devicesTitle")}
                className="divide-y rounded-lg border"
              >
                {listed.map(renderMemberRow)}
              </ul>
            ) : (
              <p className="text-muted-foreground text-xs">
                {t("iot.groups.bench.flash.devicesEmpty")}
              </p>
            )}
            <div className="flex justify-end">{renderRunButton()}</div>
          </CardContent>
        </Card>
      </div>

      <div className="lg:sticky lg:top-20 lg:self-start">
        <Card className="shadow-none">
          <CardHeader>
            <CardTitle className="text-base">{t("iot.groups.bench.flash.resultsTitle")}</CardTitle>
            {isRunning && (
              <CardAction>
                <Badge variant="outline">{t("iot.groups.bench.flash.row.running")}</Badge>
              </CardAction>
            )}
          </CardHeader>
          <CardContent>
            <GroupBenchFlashResults
              members={members}
              rows={flash.rows}
              latestByMember={latestByMember}
              labelByDeviceId={labels}
              onChooseAgain={handleChooseAgain}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
