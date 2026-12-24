import { AmbyteUnitCheck } from "@/hooks/iot/useBenchFlash/ambyte-unit-check";
import type { AmbyteClock } from "@/hooks/iot/useBenchFlash/ambyte-unit-check";
import { AmbyteWifiCheck } from "@/hooks/iot/useBenchFlash/ambyte-wifi-check";
import type { AmbyteWifi } from "@/hooks/iot/useBenchFlash/ambyte-wifi-check";
import { BenchFlash } from "@/hooks/iot/useBenchFlash/bench-flash";
import type {
  BenchFlashRecord,
  BenchFlashRelease,
  BenchFlashResult,
  BenchFlashStage,
  KeptRelease,
} from "@/hooks/iot/useBenchFlash/bench-flash";
import { SerialAmbyteClock } from "@/hooks/iot/useBenchFlash/serial-ambyte-clock";
import { SerialAmbyteWifi } from "@/hooks/iot/useBenchFlash/serial-ambyte-wifi";
import { SerialUnitRestart } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import type { PortReturnRoute } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import {
  SERIAL_ACCESS,
  flashRecord,
  readRelease,
  resetOutAgain,
} from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { SerialAccess } from "@/hooks/iot/useBenchFlash/web-serial-access";
import type { BenchFlashFamily } from "@/util/firmware-family";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { FLASH_FAMILY_SPECS } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

import type {
  GroupFlashMember,
  MemberFlashEnd,
  MemberFlashReport,
  MemberFlashed,
  MemberFlasher,
  MemberWrite,
  PersonNeed,
  UnitReturn,
} from "./group-bench-flash-run";

/** Long enough for a unit reset out of its bootloader after a refusal to boot and answer. */
const RETURN_SECONDS = 30;

const MOCK_STAGES: readonly BenchFlashStage[] = [
  "downloading",
  "connecting",
  "writing",
  "verifying",
  "restarting",
];

const MOCK_STAGE_MS = 600;

const RELEASE_UNREADABLE: BenchFlashResult = {
  outcome: "failed",
  failure: { step: "download", code: "RELEASE_UNREADABLE", values: {} },
};

function personNeedOf(route: PortReturnRoute): PersonNeed | null {
  switch (route) {
    case "choose-again":
      return "choosePort";
    case "silent":
      return "replug";
    default:
      return null;
  }
}

function endOf(result: BenchFlashResult, version: string): MemberFlashEnd {
  if (result.outcome === "succeeded") {
    return result.unit === undefined
      ? { kind: "succeeded", version }
      : { kind: "succeeded", version, unit: result.unit };
  }

  const { step, code, values, deviceMessage } = result.failure;
  return { kind: "failed", reason: { code, values }, step, deviceMessage };
}

/** The clock an Ambyte's check sets, on whichever port the restarted unit answered on. */
type ClockOn = (portOf: () => SerialPort | undefined) => AmbyteClock;

const serialClock: ClockOn = (portOf) => new SerialAmbyteClock(portOf);

/** The Wi-Fi an Ambyte is asked about, on the same port. */
type WifiOn = (portOf: () => SerialPort | undefined) => AmbyteWifi;

const serialWifi: WifiOn = (portOf) => new SerialAmbyteWifi(portOf);

/**
 * The Firmware tab's bench flash for one member of a group, on the port the group's connection
 * held, with a settings image when one was issued for it. A mock unit walks the same stages and
 * records nothing, so the tab can be tried without a board.
 */
export class BenchMemberFlasher implements MemberFlasher {
  private restart: SerialUnitRestart | null = null;

  /** `access` stands in for every family's serial access, for a bench without real ports. */
  constructor(
    private readonly access?: SerialAccess,
    private readonly clockOn: ClockOn = serialClock,
    private readonly wifiOn: WifiOn = serialWifi,
  ) {}

  offer(port: SerialPort): void {
    this.restart?.offer(port);
  }

  flash(
    member: GroupFlashMember,
    write: MemberWrite,
    report: MemberFlashReport,
  ): Promise<MemberFlashed> {
    switch (member.source.kind) {
      case "serial":
        return this.flashPort(member, member.source.port, write, report);
      case "mock":
        return this.simulate(member.family, write.release, report);
      case "bluetooth":
        // No ROM bootloader answers over Bluetooth, so nothing is started.
        return Promise.resolve({
          end: { kind: "failed", reason: { code: "BOOTLOADER_NO_ANSWER", values: {} } },
          unitReturn: Promise.resolve({ kind: "source" }),
        });
    }
  }

  private async flashPort(
    member: GroupFlashMember,
    port: SerialPort,
    write: MemberWrite,
    report: MemberFlashReport,
  ): Promise<MemberFlashed> {
    report.onStage("downloading");

    const access = this.accessFor(member.family);
    const settings = "settings" in write ? write.settings : undefined;
    const loaded = await this.load(member, write.release);
    if (loaded === undefined) {
      // No session runs to finish the issued image's row, so it is failed here.
      await settings?.record.finish(RELEASE_UNREADABLE).catch(() => undefined);

      return {
        end: {
          kind: "failed",
          reason: { code: "RELEASE_UNREADABLE", values: {} },
          step: "download",
        },
        unitReturn: Promise.resolve({ kind: "port", port }),
      };
    }

    // Read in callbacks, so held in an object the type checker does not narrow.
    const flow = { isRestarting: false, isStarted: false };
    const onStage = (stage: BenchFlashStage) => {
      flow.isRestarting = stage === "restarting";
      report.onStage(stage);
    };
    const spec = FLASH_FAMILY_SPECS[member.family];
    const restart = await SerialUnitRestart.watch(
      port,
      (route) => {
        report.onNeedsPerson(flow.isRestarting ? personNeedOf(route) : null);
      },
      access,
      (silentPort) => resetOutAgain(silentPort, spec),
    );
    this.restart = restart;

    // The credentials row comes first, as on the Firmware tab; a release adds its flash row.
    const { release } = write;
    const flashRows =
      "keeps" in release || "keeps" in loaded
        ? []
        : [flashRecord(member, release.version, loaded.manifest.version)];
    const records = [...(settings === undefined ? [] : [settings.record]), ...flashRows];
    // Started once every row is, as a refused start fails the rows before it.
    const tracked = records.map((record, index): BenchFlashRecord => {
      const isLast = index === records.length - 1;
      return {
        start: async () => {
          await record.start();
          if (isLast) {
            flow.isStarted = true;
          }
        },
        finish: (result) => record.finish(result),
      };
    });

    const check =
      settings === undefined
        ? undefined
        : new AmbyteUnitCheck(
            settings.held.thingName,
            this.clockOn(() => restart.answeredOn),
          );
    const network =
      settings === undefined
        ? undefined
        : new AmbyteWifiCheck(
            settings.held.networkNames,
            this.wifiOn(() => restart.answeredOn),
            access,
          );
    const benchFlash = new BenchFlash({
      spec,
      deviceSerial: member.serialNumber,
      release: loaded,
      settings: settings?.held.image,
      bootloader: new EsptoolBootloader(port, spec),
      records: tracked,
      restart,
      check,
      network,
      onStage,
      onProgress: () => undefined,
    });

    const version = "keeps" in loaded ? loaded.keeps : loaded.manifest.version;
    let end: MemberFlashEnd;
    try {
      end = endOf(await benchFlash.run(), version);
    } catch {
      // The record refused the start, or could not take the result.
      end = {
        kind: "failed",
        reason: {
          code: flow.isStarted ? "FLASH_RESULT_NOT_RECORDED" : "FLASH_NOT_RECORDED",
          values: {},
        },
      };
    } finally {
      flow.isRestarting = false;
      this.restart = null;
    }

    const isUntouched = !flow.isStarted || (end.kind === "failed" && end.step === "download");
    return { end, unitReturn: this.unitReturn(access, port, restart, end, isUntouched) };
  }

  private async load(
    member: GroupFlashMember,
    release: FirmwareRelease | KeptRelease,
  ): Promise<BenchFlashRelease | KeptRelease | undefined> {
    if ("keeps" in release) {
      return release;
    }
    return readRelease(member.family, release).catch(() => undefined);
  }

  private accessFor(family: BenchFlashFamily): SerialAccess {
    return this.access ?? SERIAL_ACCESS[family];
  }

  /** The port the unit answered on after the flash, searched again only when nothing has yet. */
  private async unitReturn(
    access: SerialAccess,
    port: SerialPort,
    restart: SerialUnitRestart,
    end: MemberFlashEnd,
    isUntouched: boolean,
  ): Promise<UnitReturn> {
    const answered = restart.answeredOn;
    if (answered !== undefined) {
      return { kind: "port", port: answered };
    }

    const hasSearched = end.kind === "succeeded" || end.step === "restart";
    if (isUntouched) {
      return { kind: "port", port };
    }
    if (hasSearched) {
      return { kind: "lost" };
    }

    const answer = await restart.awaitUnit(access.now() + RETURN_SECONDS * 1000);
    return answer === undefined ? { kind: "lost" } : { kind: "port", port: answer.port };
  }

  private async simulate(
    family: BenchFlashFamily,
    release: FirmwareRelease | KeptRelease,
    report: MemberFlashReport,
  ): Promise<MemberFlashed> {
    for (const stage of MOCK_STAGES) {
      report.onStage(stage);
      await this.accessFor(family).pause(MOCK_STAGE_MS);
    }

    return {
      end: { kind: "succeeded", version: "keeps" in release ? release.keeps : release.version },
      unitReturn: Promise.resolve({ kind: "source" }),
    };
  }
}
