import type { HeldSettingsImage } from "@/hooks/iot/useAmbyteSettingsImage/useAmbyteSettingsImage";
import { orpcClient } from "@/lib/orpc";
import { parseApiError } from "@/util/apiError";
import type { BenchFlashFamily } from "@/util/firmware-family";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type { FlashFamilySpec, FlashProgress } from "@repo/iot";
import { FLASH_FAMILY_SPECS } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

import { BenchIdentification } from "../useBenchIdentification/bench-identification";
import { AmbyteUnitCheck } from "./ambyte-unit-check";
import type { AmbyteClock } from "./ambyte-unit-check";
import { AmbyteWifiCheck } from "./ambyte-wifi-check";
import type { AmbyteWifi } from "./ambyte-wifi-check";
import { BenchFlash } from "./bench-flash";
import type {
  BenchFlashRecord,
  BenchFlashResult,
  BenchFlashStage,
  KeptRelease,
} from "./bench-flash";
import type { CheckedRelease } from "./checked-release";
import { ResultNotRecorded } from "./result-not-recorded";
import { RunningFlashes } from "./running-flashes";
import { SerialAmbyteClock } from "./serial-ambyte-clock";
import { SerialAmbyteWifi } from "./serial-ambyte-wifi";
import { SerialUnitRestart } from "./serial-unit-restart";
import type { PortReturnRoute, UnitAnswer } from "./serial-unit-restart";
import type { SerialAccess } from "./web-serial-access";

/** The device a flash is meant for, and its record. */
export interface FlashTarget {
  deviceId: string;
  serialNumber: string;
  family: BenchFlashFamily;
}

/** The settings image a session writes, with the credentials row that comes with it. */
export interface SettingsWrite {
  held: HeldSettingsImage;
  record: BenchFlashRecord;
}

/** The port the restarted unit answered on, once it has. */
export type AnsweredPort = () => SerialPort | undefined;

export interface BenchFlashSessionParts {
  target: FlashTarget;
  port: SerialPort;
  /** The address the unit gave before the flash, on its port or in its bootloader. */
  unitSerial: string | undefined;
  /** The release written, or the one the unit keeps while only its settings are. */
  release: CheckedRelease | KeptRelease;
  settings?: SettingsWrite;
  access: SerialAccess;
  onStage: (stage: BenchFlashStage) => void;
  onProgress: (progress: FlashProgress) => void;
  onRoute: (route: PortReturnRoute) => void;
  clockOn?: (portOf: AnsweredPort) => AmbyteClock;
  wifiOn?: (portOf: AnsweredPort) => AmbyteWifi;
}

/** How a session ended. */
export interface BenchFlashSessionEnd {
  /** False when a record refused the start, which fails the rows before it and leaves no result. */
  hasStarted: boolean;
  result?: BenchFlashResult;
  /** A row that was started did not take the result, so the record still says it is running. */
  isUnrecorded: boolean;
  /** The start was refused because the settings image holds a certificate the device lost since. */
  isImageOutdated: boolean;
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

/** A unit waits in its bootloader for the answer. */
const LOOKUP_TIMEOUT_MS = 15_000;

async function otherDeviceOf(
  { deviceId, family }: FlashTarget,
  chipMac: string,
): Promise<IotDevice | null> {
  const { device } = await orpcClient.iot.lookupIotDevice(
    { deviceType: family, serialNumber: chipMac },
    { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) },
  );
  return device?.id === deviceId ? null : device;
}

/**
 * One flash of a registered unit on a bench port: its rows, its restart, and an Ambyte's checks
 * when a settings image goes with it. Every bench flash runs through one, so all of them agree on
 * how a flash ended.
 */
export class BenchFlashSession {
  private startedRows = 0;

  private constructor(
    private readonly parts: BenchFlashSessionParts,
    private readonly restart: SerialUnitRestart,
  ) {}

  /** Notes the ports granted before the unit is reset, so its own is told apart after. */
  static async open(parts: BenchFlashSessionParts): Promise<BenchFlashSession> {
    const { target, port, onRoute, access } = parts;
    const spec = FLASH_FAMILY_SPECS[target.family];
    const restart = await SerialUnitRestart.watch(port, onRoute, access, target, (silentPort) =>
      BenchFlashSession.resetOutAgain(silentPort, spec),
    );
    return new BenchFlashSession(parts, restart);
  }

  /** Resets a unit that stayed in its downloader out of it once more, writing nothing. */
  private static async resetOutAgain(port: SerialPort, spec: FlashFamilySpec): Promise<void> {
    await new BenchIdentification(new EsptoolBootloader(port, spec), spec).run();
  }

  /** Whether a flash still runs on a port, from its first contact to the unit's last check. */
  static isRunningOn(port: SerialPort): boolean {
    return RunningFlashes.isOn(port);
  }

  /** The port a person chose again for the unit's restart. */
  offer(port: SerialPort): void {
    this.restart.offer(port);
  }

  /** The port the unit last answered on, once it has answered at all. */
  get answeredOn(): SerialPort | undefined {
    return this.restart.answeredOn;
  }

  /** Searches again for a unit that has not answered yet. */
  awaitUnit(deadline: number): Promise<UnitAnswer | undefined> {
    return this.restart.awaitUnit(deadline);
  }

  async run(): Promise<BenchFlashSessionEnd> {
    const { target, port, unitSerial, release, settings, access, onStage, onProgress } = this.parts;
    const spec = FLASH_FAMILY_SPECS[target.family];
    const records = this.records();

    const flash = new BenchFlash({
      spec,
      deviceSerial: target.serialNumber,
      unitSerial,
      otherDeviceOf: (chipMac) => otherDeviceOf(target, chipMac),
      release,
      settings: settings?.held.image,
      networkName: settings?.held.networkName,
      bootloader: new EsptoolBootloader(port, spec),
      records,
      restart: this.restart,
      ...this.ambyteChecks(),
      onStage,
      onProgress,
      now: () => access.now(),
    });

    RunningFlashes.add(this.restart);
    try {
      const result = await flash.run();
      return { hasStarted: true, result, isUnrecorded: false, isImageOutdated: false };
    } catch (error) {
      const hasStarted = this.startedRows === records.length;
      return {
        hasStarted,
        result: error instanceof ResultNotRecorded ? error.result : undefined,
        isUnrecorded: hasStarted,
        isImageOutdated: !hasStarted && parseApiError(error)?.code === "CREDENTIALS_REPLACED",
      };
    } finally {
      RunningFlashes.remove(this.restart);
    }
  }

  // The credentials row first: a retry's start can be refused, and must leave no flash row.
  private records(): BenchFlashRecord[] {
    const { target, release, settings } = this.parts;
    const rows = [
      ...(settings === undefined ? [] : [settings.record]),
      ...("keeps" in release ? [] : [flashRecord(target, release)]),
    ];

    return rows.map((row) => ({
      start: async () => {
        await row.start();
        this.startedRows += 1;
      },
      finish: (result) => row.finish(result),
    }));
  }

  private ambyteChecks() {
    const {
      settings,
      access,
      clockOn = (portOf) => new SerialAmbyteClock(portOf),
      wifiOn = (portOf) => new SerialAmbyteWifi(portOf),
    } = this.parts;
    if (settings === undefined) {
      return {};
    }

    const { thingName, networkName } = settings.held;
    const portOf = () => this.restart.answeredOn;
    return {
      check: new AmbyteUnitCheck(thingName, clockOn(portOf)),
      network: new AmbyteWifiCheck(networkName, wifiOn(portOf), access),
    };
  }
}
