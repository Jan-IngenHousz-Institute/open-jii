"use client";

import { orpc, orpcClient } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { FlashProgress } from "@repo/iot";
import { AMBIT_MANIFEST_ASSET, AmbitManifest, FLASH_FAMILY_SPECS } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

import { BenchFlash } from "./bench-flash";
import type {
  BenchFlashFailure,
  BenchFlashRecord,
  BenchFlashRelease,
  BenchFlashResult,
  BenchFlashStage,
} from "./bench-flash";
import { SerialUnitRestart } from "./serial-unit-restart";
import type { PortReturnRoute, ResetPort } from "./serial-unit-restart";
import { WebSerialAccess } from "./web-serial-access";

export type BenchFlashState =
  | { kind: "idle" }
  | { kind: "choosingPort" }
  /** `route` says how the port came back, for a unit reset before it was asked. */
  | { kind: "readingUnit"; route?: PortReturnRoute }
  /** The unit on the chosen port was asked which firmware it runs; `reported` is null when it named none. */
  | { kind: "ready"; port: SerialPort; reported: string | null }
  | {
      kind: "running";
      stage: BenchFlashStage;
      progress?: FlashProgress;
      route?: PortReturnRoute;
    }
  | { kind: "done"; version: string }
  /** Stopped before the flash row was started: nothing is recorded and nothing was written. */
  | { kind: "notStarted"; reason: "releaseUnreadable" | "recordRefused" }
  | { kind: "failed"; failure: BenchFlashFailure }
  /** The flash ran, but its result could not be recorded. */
  | { kind: "unrecorded" };

export interface FlashTarget {
  deviceId: string;
  serialNumber: string;
}

const AMBIT = FLASH_FAMILY_SPECS.ambit;

/** Long enough for a reset unit to boot and answer; a blank unit answers, but never names a version. */
const HANDED_READ_SECONDS = 30;

export const serialAccess = new WebSerialAccess();

async function readAsset(tag: string, asset: string): Promise<Uint8Array<ArrayBuffer>> {
  const file = await orpcClient.iot.downloadIotFirmwareAsset({
    family: "ambit",
    version: tag,
    asset,
  });
  return new Uint8Array(await file.arrayBuffer());
}

/** A release's manifest, read through the pass-through, with a way to download each image. */
export async function readRelease(tag: string): Promise<BenchFlashRelease> {
  const manifestBytes = await readAsset(tag, AMBIT_MANIFEST_ASSET);
  const manifest = AmbitManifest.parse(JSON.parse(new TextDecoder().decode(manifestBytes)));

  return { manifest, download: (file) => readAsset(tag, file) };
}

/** The device's flash row in the device action record, started and finished once. */
export function flashRecord(target: FlashTarget, tag: string, version: string): BenchFlashRecord {
  let flashId: string | undefined;

  return {
    start: async () => {
      const row = await orpcClient.iot.startDeviceFlash({
        deviceId: target.deviceId,
        tag,
        version,
      });
      flashId = row.id;
    },
    finish: async (result: BenchFlashResult) => {
      if (flashId === undefined) {
        throw new Error("The flash was finished before it was started");
      }
      await orpcClient.iot.finishDeviceFlash({
        deviceId: target.deviceId,
        flashId,
        ...result,
      });
    },
  };
}

/**
 * Flashes an Ambit release onto the registered unit on a bench port and records it. The port is
 * chosen and the unit asked which firmware it runs first, so a release is judged against it. A
 * port the caller already chose, and reset the unit on, is handed in: the unit is asked once it
 * is back, on whichever port it came back on, without the chooser.
 */
export function useBenchFlash(target: FlashTarget, handed?: ResetPort) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<BenchFlashState>(
    handed === undefined ? { kind: "idle" } : { kind: "readingUnit" },
  );
  const restartRef = useRef<SerialUnitRestart | null>(null);
  const readHandedRef = useRef<ResetPort | null>(null);

  const setStage = useCallback((stage: BenchFlashStage) => {
    setState({ kind: "running", stage });
  }, []);

  const setProgress = useCallback((progress: FlashProgress) => {
    setState({ kind: "running", stage: "writing", progress });
  }, []);

  const setRoute = useCallback((route: PortReturnRoute) => {
    setState({ kind: "running", stage: "restarting", route });
  }, []);

  const setReadingRoute = useCallback((route: PortReturnRoute) => {
    setState({ kind: "readingUnit", route });
  }, []);

  const readUnit = useCallback(async (port: SerialPort) => {
    setState({ kind: "readingUnit" });
    const reply = await serialAccess.read(port);

    setState({ kind: "ready", port, reported: reply?.version ?? null });
  }, []);

  // Without a port answering by the deadline, the panel offers its own chooser.
  const readHandedUnit = useCallback(
    async ({ port, grantedBefore }: ResetPort) => {
      const restart = new SerialUnitRestart(port, grantedBefore, setReadingRoute, serialAccess);
      restartRef.current = restart;

      const answer = await restart.awaitUnit(serialAccess.now() + HANDED_READ_SECONDS * 1000);
      restartRef.current = null;

      setState(
        answer === undefined
          ? { kind: "idle" }
          : { kind: "ready", port: answer.port, reported: answer.reply.version ?? null },
      );
    },
    [setReadingRoute],
  );

  const connect = useCallback(async () => {
    setState({ kind: "choosingPort" });

    const port = await navigator.serial?.requestPort().catch(() => undefined);
    if (port === undefined) {
      setState({ kind: "idle" });
      return;
    }

    await readUnit(port);
  }, [readUnit]);

  // A development remount runs the effect twice, and a port is opened by one reader at a time.
  useEffect(() => {
    if (handed === undefined || readHandedRef.current === handed) {
      return;
    }

    readHandedRef.current = handed;
    void readHandedUnit(handed);
  }, [handed, readHandedUnit]);

  const flash = useCallback(
    async (port: SerialPort, release: FirmwareRelease) => {
      setStage("downloading");

      const loaded = await readRelease(release.version).catch(() => undefined);
      if (loaded === undefined) {
        setState({ kind: "notStarted", reason: "releaseUnreadable" });
        return;
      }

      const restart = await SerialUnitRestart.watch(port, setRoute, serialAccess);
      restartRef.current = restart;

      const benchFlash = new BenchFlash({
        spec: AMBIT,
        deviceSerial: target.serialNumber,
        release: loaded,
        bootloader: new EsptoolBootloader(port, AMBIT),
        record: flashRecord(target, release.version, loaded.manifest.version),
        restart,
        onStage: setStage,
        onProgress: setProgress,
      });

      try {
        const result = await benchFlash.run();
        setState(
          result.outcome === "succeeded"
            ? { kind: "done", version: loaded.manifest.version }
            : { kind: "failed", failure: result.failure },
        );
      } catch {
        // The record refused the start, or could not take the result.
        setState((current) =>
          current.kind === "running" && current.stage !== "downloading"
            ? { kind: "unrecorded" }
            : { kind: "notStarted", reason: "recordRefused" },
        );
      } finally {
        restartRef.current = null;
        await queryClient.invalidateQueries({ queryKey: orpc.iot.listDeviceActions.key() });
      }
    },
    [queryClient, setProgress, setRoute, setStage, target],
  );

  /** Hands a port a person chose again to the restart check, or the handed read, waiting for it. */
  const chooseAgain = useCallback(async () => {
    const port = await navigator.serial?.requestPort().catch(() => undefined);
    if (port !== undefined) {
      restartRef.current?.offer(port);
    }
  }, []);

  return { state, connect, flash, chooseAgain };
}
