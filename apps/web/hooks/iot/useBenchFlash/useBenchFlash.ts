"use client";

import { useRefreshDeviceActions } from "@/hooks/iot/useRefreshDeviceActions/useRefreshDeviceActions";
import { bareFirmwareVersion } from "@/util/firmware-family";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { unzipSync } from "fflate";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { FlashWritten } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { identifyUnit } from "@repo/api/domains/iot/iot.schema";
import type { ReasonCodeDetails } from "@repo/api/shared/errors";
import type { FlashProgress } from "@repo/iot";
import {
  AMBYTE_FLASHER_ARGS,
  AmbyteFlashBundle,
  FLASH_MANIFEST_ASSET,
  FlashManifest,
} from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import type { AmbyteUnitReport } from "./ambyte-unit-check";
import type {
  BenchFlashFailure,
  BenchFlashResult,
  BenchFlashStage,
  KeptRelease,
} from "./bench-flash";
import { BenchFlashSession, flashRecord } from "./bench-flash-session";
import type { BenchFlashSessionEnd, FlashTarget, SettingsWrite } from "./bench-flash-session";
import { CheckedRelease } from "./checked-release";
import type { BenchFlashRelease, ReleaseCheck } from "./checked-release";
import { ChipRead } from "./chip-read";
import { FirmwareFiles } from "./firmware-files";
import { SerialUnitRestart, otherSerialOf } from "./serial-unit-restart";
import type { PortReturnRoute, ResetPort } from "./serial-unit-restart";
import { WebSerialAccess } from "./web-serial-access";
import type { NamedFamily, PortFailure, UnitReply, UnitStorage } from "./web-serial-access";

/**
 * The unit on the chosen port, asked which firmware it runs; `reported` is null when it named none.
 * `serial` is the address it gave, on the port or in its bootloader before.
 * `check` is the picked release being checked for it, the unit being asked once more whether it is
 * still there, or why either was refused.
 */
export interface ReadyUnit {
  kind: "ready";
  port: SerialPort;
  serial: string | undefined;
  reported: string | null;
  storage: UnitStorage;
  check?:
    | { kind: "checking" }
    | { kind: "confirming" }
    | { kind: "refused"; failure: BenchFlashFailure };
}

export type BenchFlashState =
  | { kind: "idle" }
  | { kind: "choosingPort" }
  /** `route` says how the port came back, for a unit reset before it was asked. */
  | { kind: "readingUnit"; route?: PortReturnRoute }
  | ReadyUnit
  /** The unit on the port named another MAC than the device's, so nothing is offered for it. */
  | { kind: "otherUnit"; values: ReasonCodeDetails<"UNIT_MISMATCH"> }
  /** The unit on the port said it is of another family than the device, so nothing is offered. */
  | { kind: "otherFamily"; named: NamedFamily; registered: BenchFlashFamily }
  /** The port did not open, or went while its unit was asked, so nothing is known of the unit. */
  | { kind: "portUnread"; reason: PortFailure | "portLost" }
  /** Another flash still runs on the port, so its unit was not asked anything. */
  | { kind: "portFlashing" }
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
  /** `isUnrecorded` when the platform did not take the failure. */
  | { kind: "failed"; failure: BenchFlashFailure; isUnrecorded: boolean }
  /** The write went through, but its result could not be recorded. */
  | { kind: "unrecorded" };

function unitState(
  target: FlashTarget,
  port: SerialPort,
  reply: UnitReply,
  serial = reply.serial,
): ReadyUnit | Extract<BenchFlashState, { kind: "otherUnit" | "otherFamily" }> {
  if (reply.otherFamily !== undefined) {
    return { kind: "otherFamily", named: reply.otherFamily, registered: target.family };
  }

  const reportedSerial = otherSerialOf(reply, target);
  if (reportedSerial !== undefined) {
    return {
      kind: "otherUnit",
      values: { deviceSerial: target.serialNumber, reportedSerial },
    };
  }

  return {
    kind: "ready",
    port,
    serial,
    reported: reply.version ?? null,
    storage: reply.storage ?? { kind: "unknown" },
  };
}

/** Long enough for a reset unit to boot and answer; a blank unit answers, but never names a version. */
const HANDED_READ_SECONDS = 30;

const RELEASE_UNREADABLE: BenchFlashFailure = {
  step: "download",
  code: "RELEASE_UNREADABLE",
  values: {},
};

/** The held image's certificate is no longer the device's, so the image is of no use. */
const CREDENTIALS_REPLACED: BenchFlashFailure = {
  step: "record",
  code: "CREDENTIALS_REPLACED",
  values: {},
};

const UNIT_SILENT: BenchFlashFailure = { step: "check_unit", code: "UNIT_SILENT", values: {} };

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

function endState(
  { hasStarted, result, isUnrecorded }: BenchFlashSessionEnd,
  release: CheckedRelease | KeptRelease,
  settings: SettingsWrite | undefined,
): BenchFlashState {
  if (!hasStarted) {
    return { kind: "notStarted", withSettings: settings !== undefined };
  }
  if (result?.outcome === "failed") {
    return { kind: "failed", failure: result.failure, isUnrecorded };
  }
  if (result === undefined || isUnrecorded) {
    return { kind: "unrecorded" };
  }

  const { unit } = result;
  return "keeps" in release
    ? { kind: "done", version: release.keeps, written: "settings", unit }
    : { kind: "done", version: release.version, written: "release", unit };
}

/**
 * Flashes a release onto the registered unit on a bench port and records it; an Ambyte's settings
 * image goes in the same session, or alone over the release the unit runs. The port is chosen
 * and the unit asked which firmware it runs first, so a release is judged against it. A port the
 * caller already chose, and reset the unit on, is handed in: the unit is asked once it is back,
 * on whichever port it came back on, without the chooser.
 */
export function useBenchFlash({ deviceId, serialNumber, family }: FlashTarget, handed?: ResetPort) {
  // Callers build the target while they render, and a search for its unit outlives a render.
  const target = useMemo(
    (): FlashTarget => ({ deviceId, serialNumber, family }),
    [deviceId, serialNumber, family],
  );
  const refreshRecord = useRefreshDeviceActions();
  const [state, setState] = useState<BenchFlashState>(
    handed === undefined ? { kind: "idle" } : { kind: "readingUnit" },
  );
  const [readsFor, setReadsFor] = useState(handed);
  const waitingRef = useRef<Pick<SerialUnitRestart, "offer"> | null>(null);
  const readHandedRef = useRef<ResetPort | null>(null);
  const readingRef = useRef<AbortController | null>(null);

  // Another port handed in for the same device: what the last one came to is over.
  if (handed !== undefined && handed !== readsFor) {
    setReadsFor(handed);
    setState({ kind: "readingUnit" });
  }

  const setStage = useCallback((stage: BenchFlashStage) => {
    setState({ kind: "running", stage });
  }, []);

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

  const serialAccess = SERIAL_ACCESS[family];

  // Nothing waits for a chosen unit's answer once the page is gone.
  useEffect(() => () => readingRef.current?.abort(), []);

  const readUnit = useCallback(
    async (port: SerialPort) => {
      setState({ kind: "readingUnit" });
      const reading = new AbortController();
      readingRef.current = reading;

      let reason: PortFailure | "portLost" = "portLost";
      const reply = await serialAccess.read(port, {
        onNotOpened: (failure) => {
          reason = failure;
        },
        signal: reading.signal,
      });

      setState(
        reply === undefined ? { kind: "portUnread", reason } : unitState(target, port, reply),
      );
    },
    [serialAccess, target],
  );

  const connect = useCallback(async () => {
    setState({ kind: "choosingPort" });

    const port = await navigator.serial?.requestPort().catch(() => undefined);
    if (port === undefined) {
      setState({ kind: "idle" });
      return;
    }
    if (BenchFlashSession.isRunningOn(port)) {
      setState({ kind: "portFlashing" });
      return;
    }

    await readUnit(port);
  }, [readUnit]);

  // The search opens its port only after a wait, so the one a development remount stops never does.
  useEffect(() => {
    if (handed === undefined || readHandedRef.current === handed) {
      return;
    }

    const { port, mac, grantedBefore } = handed;
    const restart = new SerialUnitRestart(port, grantedBefore, setReadingRoute, serialAccess);
    waitingRef.current = restart;

    // Without a port answering by the deadline, the panel offers its own chooser.
    const deadline = serialAccess.now() + HANDED_READ_SECONDS * 1000;
    void restart.awaitUnit(deadline).then((answer) => {
      if (restart.isStopped()) {
        return;
      }

      readHandedRef.current = handed;
      waitingRef.current = null;
      setState(
        answer === undefined ? { kind: "idle" } : unitState(target, answer.port, answer.reply, mac),
      );
    });

    return () => restart.stop();
  }, [handed, serialAccess, setReadingRoute, target]);

  const runSession = useCallback(
    async (
      { port, serial, reported, storage }: ReadyUnit,
      release: CheckedRelease | KeptRelease,
      settings?: SettingsWrite,
    ): Promise<BenchFlashResult | undefined> => {
      if (BenchFlashSession.isRunningOn(port)) {
        setState({ kind: "portFlashing" });
        return undefined;
      }
      setStage("connecting");

      const session = await BenchFlashSession.open({
        target,
        port,
        unitSerial: serial,
        release,
        settings,
        access: serialAccess,
        onStage: handleStage,
        onProgress: setProgress,
        onRoute: setRoute,
      });
      waitingRef.current = session;

      const end = await session.run();
      waitingRef.current = null;

      // Nothing touched the unit, so it stays ready for an image issued anew.
      if (end.isImageOutdated) {
        const check = { kind: "refused", failure: CREDENTIALS_REPLACED } as const;
        setState({ kind: "ready", port, serial, reported, storage, check });
        return { outcome: "failed", failure: CREDENTIALS_REPLACED };
      }

      setState(endState(end, release, settings));
      await refreshRecord();
      // Held settings stay for a retry, which can still be recorded.
      return end.isUnrecorded ? undefined : end.result;
    },
    [handleStage, refreshRecord, serialAccess, setProgress, setRoute, setStage, target],
  );

  /** Checks a release for the ready unit. A refused one leaves the unit ready, with the reason. */
  const check = useCallback(
    async (
      { port, serial, reported, storage }: ReadyUnit,
      release: FirmwareRelease,
      unfinished: FlashWritten | null,
    ): Promise<CheckedRelease | undefined> => {
      const ready: ReadyUnit = { kind: "ready", port, serial, reported, storage };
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

  /**
   * Asks the ready unit once more, straight before its device's certificate is replaced: undefined,
   * with the reason shown, when another unit is on the port or one that answered no longer does. A
   * unit that names no MAC is told apart by its chip, and may come back on another port after that.
   */
  const confirmUnit = useCallback(
    async ({ port, serial, reported, storage }: ReadyUnit): Promise<ReadyUnit | undefined> => {
      const ready: ReadyUnit = { kind: "ready", port, serial, reported, storage };
      setState({ ...ready, check: { kind: "confirming" } });

      const reply = await serialAccess.read(port);
      const now = reply && unitState(target, port, reply);
      if (now !== undefined && now.kind !== "ready") {
        setState(now);
        return undefined;
      }

      const hasStoppedAnswering = reported !== null && reply?.version === undefined;
      if (reply === undefined || hasStoppedAnswering) {
        setState({ ...ready, check: { kind: "refused", failure: UNIT_SILENT } });
        return undefined;
      }

      const namesItself = identifyUnit(reply.serial, serialNumber, family).kind !== "unnamed";
      if (namesItself) {
        setState(ready);
        return ready;
      }

      const chip = await new ChipRead(family, port, serialAccess).run();
      const back: ReadyUnit = { ...ready, port: chip.port };
      if (chip.identity.outcome === "refused") {
        const failure: BenchFlashFailure = { step: "connect", ...chip.identity.refusal };
        setState({ ...back, check: { kind: "refused", failure } });
        return undefined;
      }

      const { mac } = chip.identity;
      const read = unitState(target, chip.port, { ...reply, serial: mac });
      if (read.kind !== "ready") {
        setState(read);
        return undefined;
      }

      const confirmed: ReadyUnit = { ...back, serial: mac };
      setState(confirmed);
      return confirmed;
    },
    [family, serialAccess, serialNumber, target],
  );

  /** Writes a checked release, with the settings image in the same session when one is held. */
  const flash = useCallback(
    (unit: ReadyUnit, release: CheckedRelease, settings?: SettingsWrite) =>
      runSession(unit, release, settings),
    [runSession],
  );

  /** Writes the settings image alone; the unit must come back on the release it runs. */
  const writeSettings = useCallback(
    (unit: ReadyUnit, kept: KeptRelease, settings: SettingsWrite) =>
      runSession(unit, kept, settings),
    [runSession],
  );

  /** Hands a port a person chose again to the restart check, or the handed read, waiting for it. */
  const chooseAgain = useCallback(async () => {
    const port = await navigator.serial?.requestPort().catch(() => undefined);
    if (port !== undefined) {
      waitingRef.current?.offer(port);
    }
  }, []);

  return { state, connect, check, confirmUnit, flash, writeSettings, chooseAgain };
}
