"use client";

import type { HeldSettingsImage } from "@/hooks/iot/useAmbyteSettingsImage/useAmbyteSettingsImage";
import { orpc, orpcClient } from "@/lib/orpc";
import { bareFirmwareVersion } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { useQueryClient } from "@tanstack/react-query";
import { unzipSync } from "fflate";
import { useCallback, useEffect, useRef, useState } from "react";

import type { FlashWritten } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import type { FlashFamilySpec, FlashProgress } from "@repo/iot";
import {
  AMBYTE_FLASHER_ARGS,
  AmbyteFlashBundle,
  FLASH_FAMILY_SPECS,
  FLASH_MANIFEST_ASSET,
  FlashManifest,
} from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

import { BenchIdentification } from "../useBenchIdentification/bench-identification";
import { AmbyteUnitCheck } from "./ambyte-unit-check";
import type { AmbyteUnitReport } from "./ambyte-unit-check";
import { AmbyteWifiCheck } from "./ambyte-wifi-check";
import { BenchFlash } from "./bench-flash";
import type {
  BenchFlashFailure,
  BenchFlashParts,
  BenchFlashRecord,
  BenchFlashResult,
  BenchFlashStage,
  KeptRelease,
} from "./bench-flash";
import { CheckedRelease } from "./checked-release";
import type { BenchFlashRelease, ReleaseCheck } from "./checked-release";
import { FirmwareFiles } from "./firmware-files";
import { SerialAmbyteClock } from "./serial-ambyte-clock";
import { SerialAmbyteWifi } from "./serial-ambyte-wifi";
import { SerialUnitRestart } from "./serial-unit-restart";
import type { PortReturnRoute, ResetPort } from "./serial-unit-restart";
import { WebSerialAccess } from "./web-serial-access";
import type { UnitReply, UnitStorage } from "./web-serial-access";

/**
 * The unit on the chosen port, asked which firmware it runs; `reported` is null when it named none.
 * `check` is the picked release being checked for it, or why that release was refused.
 */
export interface ReadyUnit {
  kind: "ready";
  port: SerialPort;
  reported: string | null;
  storage: UnitStorage;
  check?: { kind: "checking" } | { kind: "refused"; failure: BenchFlashFailure };
}

export type BenchFlashState =
  | { kind: "idle" }
  | { kind: "choosingPort" }
  /** `route` says how the port came back, for a unit reset before it was asked. */
  | { kind: "readingUnit"; route?: PortReturnRoute }
  | ReadyUnit
  | {
      kind: "running";
      stage: BenchFlashStage;
      progress?: FlashProgress;
      route?: PortReturnRoute;
    }
  /**
   * `written` says whether a release went on or only per-unit images; `unit` is what an Ambyte
   * reported once it named this device's thing name.
   */
  | { kind: "done"; version: string; written: "release" | "settings"; unit?: AmbyteUnitReport }
  /**
   * The record refused the start, so nothing was written. With settings the unit does not hold
   * the credentials issued for it, and any row already started is failed.
   */
  | { kind: "notStarted"; withSettings: boolean }
  | { kind: "failed"; failure: BenchFlashFailure }
  /** The flash ran, but its result could not be recorded. */
  | { kind: "unrecorded" };

export interface FlashTarget {
  deviceId: string;
  serialNumber: string;
  family: BenchFlashFamily;
}

const readyUnit = (port: SerialPort, reply: UnitReply | undefined): ReadyUnit => ({
  kind: "ready",
  port,
  reported: reply?.version ?? null,
  storage: reply?.storage ?? { kind: "unknown" },
});

/** Long enough for a reset unit to boot and answer; a blank unit answers, but never names a version. */
const HANDED_READ_SECONDS = 30;

const RELEASE_UNREADABLE: BenchFlashFailure = {
  step: "download",
  code: "RELEASE_UNREADABLE",
  values: {},
};

export const SERIAL_ACCESS = {
  minipar: new WebSerialAccess("minipar"),
  ambit: new WebSerialAccess("ambit"),
  ambyte: new WebSerialAccess("ambyte"),
} satisfies Record<BenchFlashFamily, WebSerialAccess>;

async function readManifestRelease(
  family: BenchFlashFamily,
  tag: string,
  files: FirmwareFiles,
): Promise<BenchFlashRelease> {
  const manifestBytes = await files.read(family, tag, FLASH_MANIFEST_ASSET);
  const manifest = FlashManifest.parse(JSON.parse(new TextDecoder().decode(manifestBytes)));

  return { tag, manifest, download: (file) => files.read(family, tag, file) };
}

/** The bundle is one zip, so it is downloaded once and its images are read out of it. */
async function readAmbyteRelease(
  release: FirmwareRelease,
  files: FirmwareFiles,
): Promise<BenchFlashRelease> {
  const asset = release.assets.find((entry) => AmbyteFlashBundle.isBundleAsset(entry.name));
  if (asset === undefined) {
    throw new Error(`${release.version} carries no flash bundle`);
  }

  const entries = new Map(
    Object.entries(unzipSync(await files.read("ambyte", release.version, asset.name))),
  );
  const flasherArgs = entries.get(AMBYTE_FLASHER_ARGS);
  if (flasherArgs === undefined) {
    throw new Error(`${asset.name} has no ${AMBYTE_FLASHER_ARGS}`);
  }

  const manifest = AmbyteFlashBundle.parse(
    JSON.parse(new TextDecoder().decode(flasherArgs)),
    bareFirmwareVersion(release.version),
  );
  const download = (file: string) => {
    const data = entries.get(file);
    return data === undefined
      ? Promise.reject(new Error(`${asset.name} has no ${file}`))
      : Promise.resolve(new Uint8Array(data));
  };

  return { tag: release.version, manifest, download };
}

/** A release's flash manifest, read through the pass-through, with a way to download each image. */
function readRelease(family: BenchFlashFamily, release: FirmwareRelease, files: FirmwareFiles) {
  return family === "ambyte"
    ? readAmbyteRelease(release, files)
    : readManifestRelease(family, release.version, files);
}

/** Resets a unit that stayed in its downloader out of it once more, writing nothing. */
export async function resetOutAgain(port: SerialPort, spec: FlashFamilySpec): Promise<void> {
  await new BenchIdentification(new EsptoolBootloader(port, spec), spec).run();
}

/** The device's flash row in the device action record, started and finished once. */
export function flashRecord(
  target: FlashTarget,
  { tag, version }: { tag: string; version: string },
): BenchFlashRecord {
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
        ...(result.outcome === "failed"
          ? { outcome: "failed", failure: result.failure }
          : { outcome: "succeeded" }),
      });
    },
  };
}

/**
 * Reads a release and checks it for one unit, before anything is issued or written for it. A
 * refused release is recorded as the device's failed flash, unless its manifest named no version
 * to record or `recordsRefusal` is off. `unfinished` is the release whose write onto the device
 * failed part way. `files` is what a run over many units reads its release from.
 */
export async function checkRelease(
  target: FlashTarget,
  release: FirmwareRelease,
  unit: UnitStorage,
  {
    recordsRefusal = true,
    unfinished = null,
    files = new FirmwareFiles(),
  }: { recordsRefusal?: boolean; unfinished?: FlashWritten | null; files?: FirmwareFiles } = {},
): Promise<ReleaseCheck> {
  const read = await readRelease(target.family, release, files).catch(() => undefined);
  if (read === undefined) {
    return { outcome: "refused", failure: RELEASE_UNREADABLE };
  }

  const checked = await CheckedRelease.check(target.family, read, unit, unfinished);

  if (checked.outcome === "refused" && recordsRefusal) {
    const record = flashRecord(target, { tag: read.tag, version: read.manifest.version });
    // The refusal stands whether or not the platform keeps it.
    await record
      .start()
      .then(() => record.finish({ outcome: "failed", failure: checked.failure }))
      .catch(() => undefined);
  }

  return checked;
}

/** What a session writes besides the release, and the rows and check that come with it. */
export interface SettingsWrite {
  held: HeldSettingsImage;
  record: BenchFlashRecord;
}

/**
 * Flashes a release onto the registered unit on a bench port and records it; an Ambyte's settings
 * image goes in the same session, or alone over the release the unit runs. The port is chosen
 * and the unit asked which firmware it runs first, so a release is judged against it. A port the
 * caller already chose, and reset the unit on, is handed in: the unit is asked once it is back,
 * on whichever port it came back on, without the chooser.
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

  const refreshRecord = useCallback(
    () => queryClient.invalidateQueries({ queryKey: orpc.iot.listDeviceActions.key() }),
    [queryClient],
  );

  // The rows are finished before the unit is asked about its network.
  const handleStage = useCallback(
    (stage: BenchFlashStage) => {
      setStage(stage);
      if (stage === "joining") {
        void refreshRecord();
      }
    },
    [refreshRecord, setStage],
  );

  const setProgress = useCallback((progress: FlashProgress) => {
    setState({ kind: "running", stage: "writing", progress });
  }, []);

  const setRoute = useCallback((route: PortReturnRoute) => {
    setState({ kind: "running", stage: "restarting", route });
  }, []);

  const setReadingRoute = useCallback((route: PortReturnRoute) => {
    setState({ kind: "readingUnit", route });
  }, []);

  const { family } = target;
  const serialAccess = SERIAL_ACCESS[family];

  const readUnit = useCallback(
    async (port: SerialPort) => {
      setState({ kind: "readingUnit" });
      const reply = await serialAccess.read(port);

      setState(readyUnit(port, reply));
    },
    [serialAccess],
  );

  // Without a port answering by the deadline, the panel offers its own chooser.
  const readHandedUnit = useCallback(
    async ({ port, grantedBefore }: ResetPort) => {
      const restart = new SerialUnitRestart(port, grantedBefore, setReadingRoute, serialAccess);
      restartRef.current = restart;

      const answer = await restart.awaitUnit(serialAccess.now() + HANDED_READ_SECONDS * 1000);
      restartRef.current = null;

      setState(answer === undefined ? { kind: "idle" } : readyUnit(answer.port, answer.reply));
    },
    [serialAccess, setReadingRoute],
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

  const runSession = useCallback(
    async (
      port: SerialPort,
      session: Pick<BenchFlashParts, "release" | "records"> & {
        version: string;
        settings?: SettingsWrite;
      },
    ): Promise<BenchFlashResult | undefined> => {
      setStage("connecting");

      const spec = FLASH_FAMILY_SPECS[family];
      const restart = await SerialUnitRestart.watch(port, setRoute, serialAccess, (silentPort) =>
        resetOutAgain(silentPort, spec),
      );
      restartRef.current = restart;

      const { settings } = session;
      const written = "keeps" in session.release ? "settings" : "release";
      const check =
        settings === undefined
          ? undefined
          : new AmbyteUnitCheck(
              settings.held.thingName,
              new SerialAmbyteClock(() => restart.answeredOn),
            );
      const network =
        settings === undefined
          ? undefined
          : new AmbyteWifiCheck(
              settings.held.networkNames,
              new SerialAmbyteWifi(() => restart.answeredOn),
              serialAccess,
            );

      // Set in a callback, so held in an object the type checker does not narrow.
      const flow = { hasStarted: false };
      const benchFlash = new BenchFlash({
        spec,
        deviceSerial: target.serialNumber,
        release: session.release,
        settings: settings?.held.image,
        bootloader: new EsptoolBootloader(port, spec),
        records: session.records,
        restart,
        check,
        network,
        onStage: (stage) => {
          flow.hasStarted = true;
          handleStage(stage);
        },
        onProgress: setProgress,
      });

      try {
        const result = await benchFlash.run();
        setState(
          result.outcome === "succeeded"
            ? { kind: "done", version: session.version, written, unit: result.unit }
            : { kind: "failed", failure: result.failure },
        );
        return result;
      } catch {
        // A record refused the start, or could not take the result.
        setState(
          flow.hasStarted
            ? { kind: "unrecorded" }
            : { kind: "notStarted", withSettings: settings !== undefined },
        );
        return undefined;
      } finally {
        restartRef.current = null;
        await refreshRecord();
      }
    },
    [
      family,
      handleStage,
      refreshRecord,
      serialAccess,
      setProgress,
      setRoute,
      setStage,
      target.serialNumber,
    ],
  );

  /** Checks a release for the ready unit. A refused one leaves the unit ready, with the reason. */
  const check = useCallback(
    async (
      { port, reported, storage }: ReadyUnit,
      release: FirmwareRelease,
      unfinished: FlashWritten | null,
    ): Promise<CheckedRelease | undefined> => {
      const ready: ReadyUnit = { kind: "ready", port, reported, storage };
      setState({ ...ready, check: { kind: "checking" } });

      const checked = await checkRelease(target, release, storage, { unfinished });
      if (checked.outcome === "passed") {
        setState(ready);
        return checked.release;
      }

      setState({ ...ready, check: { kind: "refused", failure: checked.failure } });
      await refreshRecord();
      return undefined;
    },
    [refreshRecord, target],
  );

  /** Writes a checked release, with the settings image in the same session when one is held. */
  const flash = useCallback(
    (port: SerialPort, release: CheckedRelease, settings?: SettingsWrite) => {
      // The credentials row first: a retry's start can be refused, and must leave no flash row.
      const records = [
        ...(settings === undefined ? [] : [settings.record]),
        flashRecord(target, release),
      ];

      return runSession(port, { release, version: release.version, records, settings });
    },
    [runSession, target],
  );

  /** Writes the settings image alone; the unit must come back on the release it runs. */
  const writeSettings = useCallback(
    (port: SerialPort, kept: KeptRelease, settings: SettingsWrite) =>
      runSession(port, {
        release: kept,
        version: kept.keeps,
        records: [settings.record],
        settings,
      }),
    [runSession],
  );

  /** Hands a port a person chose again to the restart check, or the handed read, waiting for it. */
  const chooseAgain = useCallback(async () => {
    const port = await navigator.serial?.requestPort().catch(() => undefined);
    if (port !== undefined) {
      restartRef.current?.offer(port);
    }
  }, []);

  return { state, connect, check, flash, writeSettings, chooseAgain };
}
