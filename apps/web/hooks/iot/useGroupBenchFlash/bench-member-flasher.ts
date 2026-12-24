import { BenchFlash } from "@/hooks/iot/useBenchFlash/bench-flash";
import type {
  BenchFlashRecord,
  BenchFlashResult,
  BenchFlashStage,
} from "@/hooks/iot/useBenchFlash/bench-flash";
import { SerialUnitRestart } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { SERIAL_ACCESS, flashRecord, readRelease } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { SerialAccess } from "@/hooks/iot/useBenchFlash/web-serial-access";
import type { BenchFlashFamily } from "@/util/firmware-family";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { AMBIT_MANIFEST_ASSET, FLASH_FAMILY_SPECS } from "@repo/iot";
import { EsptoolBootloader } from "@repo/iot/flash/web/esptool-bootloader";
import type { SerialPort } from "@repo/iot/transport/web";

import type {
  GroupFlashMember,
  MemberFlashEnd,
  MemberFlashReport,
  MemberFlashed,
  MemberFlasher,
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

function endOf(result: BenchFlashResult, version: string): MemberFlashEnd {
  if (result.outcome === "succeeded") {
    return { kind: "succeeded", version };
  }

  const { step, code, values, deviceMessage } = result.failure;
  return { kind: "failed", reason: { code, values }, step, deviceMessage };
}

/**
 * The Firmware tab's bench flash for one member of a group, on the port the group's connection
 * held. A mock unit walks the same stages and records nothing, so the tab can be tried without a
 * board.
 */
export class BenchMemberFlasher implements MemberFlasher {
  private restart: SerialUnitRestart | null = null;

  /** `access` stands in for every family's serial access, for a bench without real ports. */
  constructor(private readonly access?: SerialAccess) {}

  offer(port: SerialPort): void {
    this.restart?.offer(port);
  }

  flash(
    member: GroupFlashMember,
    release: FirmwareRelease,
    report: MemberFlashReport,
  ): Promise<MemberFlashed> {
    switch (member.source.kind) {
      case "serial":
        return this.flashPort(member, member.source.port, release, report);
      case "mock":
        return this.simulate(member.family, release, report);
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
    release: FirmwareRelease,
    report: MemberFlashReport,
  ): Promise<MemberFlashed> {
    report.onStage("downloading");

    const access = this.accessFor(member.family);
    const loaded = await readRelease(member.family, release).catch(() => undefined);
    if (loaded === undefined) {
      return {
        end: {
          kind: "failed",
          reason: { code: "RELEASE_DOWNLOAD_FAILED", values: { file: AMBIT_MANIFEST_ASSET } },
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
    const restart = await SerialUnitRestart.watch(
      port,
      (route) => {
        report.onNeedsPerson(flow.isRestarting && route === "choose-again");
      },
      access,
    );
    this.restart = restart;

    const record = flashRecord(member, release.version, loaded.manifest.version);
    const tracked: BenchFlashRecord = {
      start: async () => {
        await record.start();
        flow.isStarted = true;
      },
      finish: (result) => record.finish(result),
    };

    const spec = FLASH_FAMILY_SPECS[member.family];
    const benchFlash = new BenchFlash({
      spec,
      deviceSerial: member.serialNumber,
      release: loaded,
      bootloader: new EsptoolBootloader(port, spec),
      records: [tracked],
      restart,
      onStage,
      onProgress: () => undefined,
    });

    let end: MemberFlashEnd;
    try {
      end = endOf(await benchFlash.run(), loaded.manifest.version);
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
    release: FirmwareRelease,
    report: MemberFlashReport,
  ): Promise<MemberFlashed> {
    for (const stage of MOCK_STAGES) {
      report.onStage(stage);
      await this.accessFor(family).pause(MOCK_STAGE_MS);
    }

    return {
      end: { kind: "succeeded", version: release.version },
      unitReturn: Promise.resolve({ kind: "source" }),
    };
  }
}
