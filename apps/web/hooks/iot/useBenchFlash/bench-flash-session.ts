import type { HeldSettingsImage } from "@/hooks/iot/useAmbyteSettingsImage/useAmbyteSettingsImage";
import { orpcClient } from "@/lib/orpc";
import type { BenchFlashFamily } from "@/util/firmware-family";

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
 * One flash of a registered unit on a bench port: its rows, its restart, and an Ambyte's checks
 * when a settings image goes with it. Every bench flash runs through one, so all of them agree on
 * how a flash ended.
 */
export class BenchFlashSession {
  /** A session runs to its end when its page is left, so what runs is known beyond any page. */
  private static readonly running = new Set<BenchFlashSession>();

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
    return [...BenchFlashSession.running].some((session) => session.restart.uses(port));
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
    const { target, port, release, settings, access, onStage, onProgress } = this.parts;
    const spec = FLASH_FAMILY_SPECS[target.family];
    const records = this.records();

    const flash = new BenchFlash({
      spec,
      deviceSerial: target.serialNumber,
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

    BenchFlashSession.running.add(this);
    try {
      return { hasStarted: true, result: await flash.run(), isUnrecorded: false };
    } catch (error) {
      const hasStarted = this.startedRows === records.length;
      return {
        hasStarted,
        result: error instanceof ResultNotRecorded ? error.result : undefined,
        isUnrecorded: hasStarted,
      };
    } finally {
      BenchFlashSession.running.delete(this);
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
