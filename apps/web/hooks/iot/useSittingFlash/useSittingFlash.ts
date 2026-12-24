"use client";

import {
  familyFlashEligibility,
  flashEligibility,
} from "@/components/iot-devices/groups/group-bench-flash-eligibility";
import { BenchMemberFlasher } from "@/hooks/iot/useGroupBenchFlash/bench-member-flasher";
import { GroupBenchFlashRun } from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type {
  BenchHandOver,
  GroupFlashMember,
  GroupFlashRow,
  MemberFlasher,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import { iotDeviceQuery } from "@/hooks/iot/useIotDevice/iot-device-query";
import { orpc } from "@/lib/orpc";
import { FLASHABLE_RELEASE, defaultRelease } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";

/** How a unit's flash ended: flashed, skipped with a reason, or failed at a step. */
export type SittingFlashEnd = Extract<GroupFlashRow, { kind: "succeeded" | "skipped" | "failed" }>;

function isEnd(row: GroupFlashRow): row is SittingFlashEnd {
  return row.kind === "succeeded" || row.kind === "skipped" || row.kind === "failed";
}

/**
 * A sitting's flash: the release its family's units are flashed with, picked as the group flash
 * picks one, whether the operator may flash the unit's device, and each unit's flash through the
 * group flash's run of one member.
 */
export function useSittingFlash(
  family: CalibrationFamily,
  options: { enabled: boolean; deviceId: string | null },
) {
  const queryClient = useQueryClient();
  const eligibility = familyFlashEligibility(family);
  const isFamilyFlashed = options.enabled && eligibility.kind === "eligible";
  const device = useQuery({
    ...iotDeviceQuery(orpc, options.deviceId ?? ""),
    enabled: isFamilyFlashed && options.deviceId !== null,
  });
  const unitEligibility =
    isFamilyFlashed && options.deviceId !== null
      ? flashEligibility(family, device.data?.capabilities)
      : null;
  const families = isFamilyFlashed ? [eligibility.family] : [];
  const releaseReads = useQueries({
    queries: families.map((flashFamily) =>
      orpc.iot.listIotFirmwareReleases.queryOptions({ input: { family: flashFamily } }),
    ),
  });
  const releaseRead = releaseReads.at(0);
  const flashFamily = families.at(0);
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
    async (member: GroupFlashMember, bench: BenchHandOver): Promise<SittingFlashEnd | null> => {
      // Read after the run, so held in an object the type checker does not narrow.
      const ended: { row: GroupFlashRow } = { row: { kind: "waiting" } };
      const run = new GroupBenchFlashRun({
        action: { kind: "flash" },
        members: [member],
        flasher,
        bench,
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
        await queryClient.invalidateQueries({ queryKey: orpc.iot.listDeviceActions.key() });
        setIsFlashing(false);
      }
      return isEnd(ended.row) ? ended.row : null;
    },
    [flasher, queryClient],
  );

  /** The one place a flash opens the port chooser: a person answering Needs a person. */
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
    isReleasesError: releaseRead?.isError ?? false,
    unitEligibility,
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
