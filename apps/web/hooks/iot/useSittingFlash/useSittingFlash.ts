"use client";

import { familyFlashEligibility } from "@/components/iot-devices/groups/group-bench-flash-eligibility";
import type {
  FamilyFlashEligibility,
  FamilyFlashIneligibility,
} from "@/components/iot-devices/groups/group-bench-flash-eligibility";
import { FirmwareFiles } from "@/hooks/iot/useBenchFlash/firmware-files";
import { BenchMemberFlasher } from "@/hooks/iot/useGroupBenchFlash/bench-member-flasher";
import { GroupBenchFlashRun } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type {
  BenchHandOver,
  GroupFlashEndRow,
  GroupFlashMember,
  GroupFlashRow,
  MemberFlasher,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import {
  hasNoReleaseRepository,
  iotFirmwareReleasesQuery,
} from "@/hooks/iot/useIotFirmwareReleases/iot-firmware-releases-query";
import { useRefreshDeviceActions } from "@/hooks/iot/useRefreshDeviceActions/useRefreshDeviceActions";
import { orpc } from "@/lib/orpc";
import { FLASHABLE_RELEASE, defaultRelease } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { useQueries } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";

/** An Ambyte is not calibrated, so a group's Bench tab prepares it rather than a sitting. */
export type SittingFlashIneligibility = FamilyFlashIneligibility | "preparedInGroup";

export type SittingFlashEligibility =
  | Extract<FamilyFlashEligibility, { kind: "eligible" }>
  | { kind: "ineligible"; reason: SittingFlashIneligibility };

function sittingFlashEligibility(family: CalibrationFamily): SittingFlashEligibility {
  return family === "ambyte"
    ? { kind: "ineligible", reason: "preparedInGroup" }
    : familyFlashEligibility(family);
}

/**
 * A sitting's flash: the release its family's units are flashed with, picked as the group flash
 * picks one, and each unit's flash through the group flash's run of one member.
 */
export function useSittingFlash(family: CalibrationFamily, options: { enabled: boolean }) {
  const refreshDeviceActions = useRefreshDeviceActions();
  const familyEligibility = sittingFlashEligibility(family);
  const isFamilyFlashed = options.enabled && familyEligibility.kind === "eligible";
  const families = isFamilyFlashed ? [familyEligibility.family] : [];
  const releaseReads = useQueries({
    queries: families.map((flashFamily) => iotFirmwareReleasesQuery(orpc, flashFamily)),
  });
  const releaseRead = releaseReads.at(0);
  const isWithoutReleases = hasNoReleaseRepository(releaseRead?.error);
  const eligibility: SittingFlashEligibility = isWithoutReleases
    ? { kind: "ineligible", reason: "noFirmware" }
    : familyEligibility;
  const flashFamily = isWithoutReleases ? undefined : families.at(0);
  const releases =
    flashFamily === undefined
      ? undefined
      : releaseRead?.data?.releases.filter(FLASHABLE_RELEASE[flashFamily]);
  const newestStable =
    flashFamily === undefined ? undefined : defaultRelease(flashFamily, releases ?? [], null);

  // Only a pick the operator made is held; until then the page's own release is picked.
  const [pick, setPick] = useState<{ tag: string | null } | null>(null);
  const pickedTag = pick === null ? (newestStable?.version ?? null) : pick.tag;
  const release: FirmwareRelease | null =
    releases?.find((candidate) => candidate.version === pickedTag) ?? null;

  const [flasher] = useState<MemberFlasher>(() => new BenchMemberFlasher());
  const [files] = useState(() => new FirmwareFiles());
  const [row, setRow] = useState<GroupFlashRow | null>(null);
  // A row ends before the unit's port is handed back, so the run is what counts.
  const [isFlashing, setIsFlashing] = useState(false);

  const pickRelease = useCallback((_family: BenchFlashFamily, tag: string | null) => {
    setPick({ tag });
  }, []);

  const retryReleases = useCallback(() => {
    void releaseRead?.refetch();
  }, [releaseRead]);

  /** Flashes one unit, handing its port over and back, and resolves to how its row ended. */
  const flash = useCallback(
    async (member: GroupFlashMember, bench: BenchHandOver): Promise<GroupFlashEndRow | null> => {
      // Read after the run, so held in an object the type checker does not narrow.
      const ended: { row: GroupFlashRow } = { row: { kind: "waiting" } };
      const run = new GroupBenchFlashRun({
        action: { kind: "flash" },
        members: [member],
        flasher,
        bench,
        files,
        onRow: (_deviceId, next) => {
          ended.row = next;
          setRow(next);
        },
      });
      setRow({ kind: "waiting" });
      setIsFlashing(true);

      try {
        await run.run();
      } finally {
        await refreshDeviceActions();
        setIsFlashing(false);
      }
      return GroupBenchFlashRun.isEnd(ended.row) ? ended.row : null;
    },
    [files, flasher, refreshDeviceActions],
  );

  /** The one place a flash opens the port chooser: a person answering Needs your action. */
  const chooseAgain = useCallback(async () => {
    const port = await navigator.serial?.requestPort().catch(() => undefined);
    if (port !== undefined) {
      flasher.offer(port);
    }
  }, [flasher]);

  const forget = useCallback(() => {
    setRow(null);
  }, []);

  return {
    eligibility,
    flashFamily,
    releases,
    isReleasesLoading: releaseRead?.isPending ?? false,
    isReleasesError: !isWithoutReleases && (releaseRead?.isError ?? false),
    pickedTag,
    /** Nobody picked yet, so `pickedTag` is the page's own choice. */
    isDefaultPick: pick === null,
    release,
    pickRelease,
    retryReleases,
    row,
    isFlashing,
    flash,
    chooseAgain,
    forget,
  };
}
