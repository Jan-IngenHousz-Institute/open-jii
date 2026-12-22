"use client";

import { orpc } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { BenchMemberFlasher } from "./bench-member-flasher";
import { GroupBenchFlashRun } from "./group-bench-flash-run";
import type {
  BenchHandOver,
  GroupFlashMember,
  GroupFlashRow,
  MemberFlasher,
} from "./group-bench-flash-run";

const WAITING: GroupFlashRow = { kind: "waiting" };

/** Each member's row in the run, by device id. */
export type GroupFlashRows = ReadonlyMap<string, GroupFlashRow>;

/**
 * A bench flash over a group's matched members, one at a time. Rows live only as long as the
 * page: after a reload the device action record says how each member's last flash ended.
 */
export function useGroupBenchFlash() {
  const queryClient = useQueryClient();
  const [flasher] = useState<MemberFlasher>(() => new BenchMemberFlasher());
  const [rows, setRows] = useState<GroupFlashRows>(new Map());
  const [isRunning, setIsRunning] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const runRef = useRef<GroupBenchFlashRun | null>(null);

  // Leaving lets the running member finish and record its row, as a flash of one device does.
  useEffect(
    () => () => {
      runRef.current?.stopAfterCurrent();
    },
    [],
  );

  const setRow = useCallback((deviceId: string, row: GroupFlashRow) => {
    setRows((previous) => new Map(previous).set(deviceId, row));
  }, []);

  const start = useCallback(
    async (members: GroupFlashMember[], bench: BenchHandOver) => {
      const run = new GroupBenchFlashRun({ members, flasher, bench, onRow: setRow });
      runRef.current = run;
      setRows(
        new Map(members.map((member): [string, GroupFlashRow] => [member.deviceId, WAITING])),
      );
      setIsRunning(true);
      setIsStopping(false);

      try {
        await run.run();
      } finally {
        runRef.current = null;
        setIsRunning(false);
        setIsStopping(false);
        await queryClient.invalidateQueries({ queryKey: orpc.iot.listDeviceActions.key() });
      }
    },
    [flasher, queryClient, setRow],
  );

  const stop = useCallback(() => {
    runRef.current?.stopAfterCurrent();
    setIsStopping(true);
  }, []);

  /** The one place a run opens the port chooser: a person answering Needs a person. */
  const chooseAgain = useCallback(async () => {
    const port = await navigator.serial?.requestPort().catch(() => undefined);
    if (port !== undefined) {
      flasher.offer(port);
    }
  }, [flasher]);

  return { rows, isRunning, isStopping, start, stop, chooseAgain };
}

export type GroupBenchFlashControls = ReturnType<typeof useGroupBenchFlash>;
