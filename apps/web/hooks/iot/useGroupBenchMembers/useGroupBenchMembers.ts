"use client";

import type {
  DeviceAccessRead,
  FlashEligibility,
} from "@/components/iot-devices/groups/group-bench-flash-eligibility";
import { GroupBenchFlashRun } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type {
  GroupFlashMember,
  MemberRelease,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type { GroupFlashRows } from "@/hooks/iot/useGroupBenchFlash/useGroupBenchFlash";
import { iotDeviceQuery } from "@/hooks/iot/useIotDevice/iot-device-query";
import {
  hasNoReleaseRepository,
  iotFirmwareReleasesQuery,
} from "@/hooks/iot/useIotFirmwareReleases/iot-firmware-releases-query";
import type { BenchUnit } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { orpc } from "@/lib/orpc";
import { resolveDeviceLabel } from "@/util/device-presentation";
import { FLASHABLE_RELEASE, defaultRelease } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { useQueries } from "@tanstack/react-query";
import { useState } from "react";

import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";

/** One family's releases among the members an action reaches, with the one its members get. */
export interface GroupBenchFamily {
  family: BenchFlashFamily;
  /** The releases a bench can flash, newest first; undefined while they load. */
  releases: FirmwareRelease[] | undefined;
  isError: boolean;
  picked: FirmwareRelease | null;
  /** Nobody picked yet, so `picked` is the page's own choice. */
  isDefault: boolean;
}

interface GroupBenchMembersOptions {
  members: IotDeviceGroupMember[];
  /** The unit each member is on this computer through. */
  unitByMember: ReadonlyMap<string, BenchUnit>;
  /** The run's rows, so a member keeps its place while the run holds its port. */
  rows: GroupFlashRows;
  /** Whether the action reaches a member of a family, for what this person may do with it. */
  eligibilityOf: (deviceType: SensorFamily, read: DeviceAccessRead) => FlashEligibility;
  /** What it means for a family's members that no release is picked for them. */
  withoutRelease: Extract<MemberRelease, { kind: "none" | "running" }>;
}

function eligibleFamily(eligibility: FlashEligibility | undefined): BenchFlashFamily | undefined {
  return eligibility?.kind === "eligible" ? eligibility.family : undefined;
}

function isDefined<T>(value: T | undefined): value is T {
  return value !== undefined;
}

/**
 * The members on this computer as an action of the Bench tab sees them: which it reaches, one
 * release per family among those, and each connected one as the run takes it.
 */
export function useGroupBenchMembers({
  members,
  unitByMember,
  rows,
  eligibilityOf,
  withoutRelease,
}: GroupBenchMembersOptions) {
  const { t } = useTranslation("iot");
  // Only the families the operator changed; the rest keep the release the page picks.
  const [picks, setPicks] = useState<ReadonlyMap<BenchFlashFamily, string | null>>(new Map());

  const listed = members.filter(
    (member) => unitByMember.has(member.deviceId) || rows.has(member.deviceId),
  );
  const devices = useQueries({
    queries: listed.map((member) => iotDeviceQuery(orpc, member.deviceId)),
  });
  const accessById = new Map(
    listed.map((member, index) => [
      member.deviceId,
      eligibilityOf(member.deviceType, devices[index]),
    ]),
  );

  const reached = [
    ...new Set(listed.map((member) => eligibleFamily(accessById.get(member.deviceId)))),
  ].filter(isDefined);
  const releaseReads = useQueries({
    queries: reached.map((family) => iotFirmwareReleasesQuery(orpc, family)),
  });
  const withoutReleases = new Set(
    reached.filter((_family, index) => hasNoReleaseRepository(releaseReads.at(index)?.error)),
  );
  const eligibilityById = new Map(
    [...accessById].map(([deviceId, access]) => [deviceId, withFirmware(access)]),
  );
  const isReadingReleases = releaseReads.some((read) => read.isPending);

  const families = reached.flatMap((family, index): GroupBenchFamily[] => {
    if (withoutReleases.has(family)) return [];

    const read = releaseReads.at(index);
    const releases = read?.data?.releases.filter(FLASHABLE_RELEASE[family]);
    const isDefault = !picks.has(family);
    const picked = isDefault
      ? defaultRelease(family, releases ?? [], null)
      : releases?.find((release) => release.version === picks.get(family));

    const isError = read?.isError ?? false;
    return [{ family, releases, isError, picked: picked ?? null, isDefault }];
  });
  const familyByName = new Map(families.map((entry) => [entry.family, entry]));

  const labels = new Map(members.map((member) => [member.deviceId, resolveDeviceLabel(member, t)]));

  function withFirmware(access: FlashEligibility): FlashEligibility {
    const isWithoutFirmware = access.kind === "eligible" && withoutReleases.has(access.family);
    return isWithoutFirmware ? { kind: "ineligible", reason: "noFirmware" } : access;
  }

  function memberRelease(family: BenchFlashFamily): MemberRelease {
    const entry = familyByName.get(family);
    if (entry?.isError === true) {
      return { kind: "unread" };
    }

    const release = entry?.picked ?? null;
    return release === null
      ? withoutRelease
      : { kind: "picked", release, isDefault: !picks.has(family) };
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
        unitSerial: unit.state.serial,
        source: unit.source,
        release: memberRelease(family),
        ...GroupBenchFlashRun.firmwareOf(unit.state.identity),
      },
    ];
  });

  function pickRelease(family: BenchFlashFamily, tag: string | null) {
    setPicks((previous) => new Map(previous).set(family, tag));
  }

  function retryReleases(family: BenchFlashFamily) {
    void releaseReads.at(reached.indexOf(family))?.refetch();
  }

  function retryAccess(deviceId: string) {
    void devices.at(listed.findIndex((member) => member.deviceId === deviceId))?.refetch();
  }

  return {
    listed,
    labels,
    eligibilityById,
    families,
    memberRelease,
    runMembers,
    /** A start now would skip a family whose releases have not arrived as if none was picked. */
    canStart: runMembers.length > 0 && !isReadingReleases,
    pickRelease,
    retryReleases,
    /** Reads again what this person may do with a member whose device could not be read. */
    retryAccess,
  };
}
