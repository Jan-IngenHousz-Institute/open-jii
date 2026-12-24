import type { BenchFlashStage, KeptRelease } from "@/hooks/iot/useBenchFlash/bench-flash";
import { BenchFlashSession } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import type {
  BenchFlashSessionEnd,
  BenchFlashSessionParts,
} from "@/hooks/iot/useBenchFlash/bench-flash-session";
import type { CheckedRelease, ReleaseCheck } from "@/hooks/iot/useBenchFlash/checked-release";
import type { FirmwareFiles } from "@/hooks/iot/useBenchFlash/firmware-files";
import type { PortReturnRoute } from "@/hooks/iot/useBenchFlash/serial-unit-restart";
import { SERIAL_ACCESS, checkRelease } from "@/hooks/iot/useBenchFlash/useBenchFlash";
import type { SerialAccess } from "@/hooks/iot/useBenchFlash/web-serial-access";
import type { BenchFlashFamily } from "@/util/firmware-family";

import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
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
  "connecting",
  "writing",
  "verifying",
  "restarting",
];

const MOCK_STAGE_MS = 600;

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

function endOf(
  { hasStarted, result, isUnrecorded }: BenchFlashSessionEnd,
  release: CheckedRelease | KeptRelease,
): MemberFlashEnd {
  if (!hasStarted) {
    return { kind: "failed", reason: { code: "FLASH_NOT_RECORDED", values: {} } };
  }

  if (result?.outcome === "failed") {
    const { step, code, values, deviceMessage } = result.failure;
    return { kind: "failed", reason: { code, values }, step, deviceMessage, isUnrecorded };
  }

  if (result === undefined || isUnrecorded) {
    return { kind: "failed", reason: { code: "FLASH_RESULT_NOT_RECORDED", values: {} } };
  }

  const version = "keeps" in release ? release.keeps : release.version;
  return result.unit === undefined
    ? { kind: "succeeded", version }
    : { kind: "succeeded", version, unit: result.unit };
}

/**
 * The Firmware tab's bench flash for one member of a group, on the port the group's connection
 * held, with a settings image when one was issued for it. A mock unit walks the same stages and
 * records nothing, so the tab can be tried without a board.
 */
export class BenchMemberFlasher implements MemberFlasher {
  private session: BenchFlashSession | null = null;

  /** `access` stands in for every family's serial access, for a bench without real ports. */
  constructor(
    private readonly access?: SerialAccess,
    private readonly clockOn?: BenchFlashSessionParts["clockOn"],
    private readonly wifiOn?: BenchFlashSessionParts["wifiOn"],
  ) {}

  offer(port: SerialPort): void {
    this.session?.offer(port);
  }

  /** A mock unit's release is checked like any other, and its refusal is not recorded. */
  check(
    member: GroupFlashMember,
    release: FirmwareRelease,
    files: FirmwareFiles,
  ): Promise<ReleaseCheck> {
    const recordsRefusal = member.source.kind === "serial";
    return checkRelease(member, release, member.storage, { recordsRefusal, files });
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
    const access = this.accessFor(member.family);
    const { release } = write;

    // Read in a callback, so held in an object the type checker does not narrow.
    const flow = { isRestarting: false };
    const session = await BenchFlashSession.open({
      target: member,
      port,
      unitSerial: member.unitSerial,
      release,
      settings: "settings" in write ? write.settings : undefined,
      access,
      onStage: (stage) => {
        flow.isRestarting = stage === "restarting";
        report.onStage(stage);
      },
      onProgress: () => undefined,
      onRoute: (route) => {
        report.onNeedsPerson(flow.isRestarting ? personNeedOf(route) : null);
      },
      clockOn: this.clockOn,
      wifiOn: this.wifiOn,
    });
    this.session = session;

    const sessionEnd = await session.run();
    flow.isRestarting = false;
    this.session = null;

    const end = endOf(sessionEnd, release);
    const isUntouched =
      !sessionEnd.hasStarted || (end.kind === "failed" && end.step === "download");
    return { end, unitReturn: this.unitReturn(access, port, session, end, isUntouched) };
  }

  private accessFor(family: BenchFlashFamily): SerialAccess {
    return this.access ?? SERIAL_ACCESS[family];
  }

  /** The port the unit answered on after the flash, searched again only when nothing has yet. */
  private async unitReturn(
    access: SerialAccess,
    port: SerialPort,
    session: BenchFlashSession,
    end: MemberFlashEnd,
    isUntouched: boolean,
  ): Promise<UnitReturn> {
    const answered = session.answeredOn;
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

    const answer = await session.awaitUnit(access.now() + RETURN_SECONDS * 1000);
    return answer === undefined ? { kind: "lost" } : { kind: "port", port: answer.port };
  }

  private async simulate(
    family: BenchFlashFamily,
    release: CheckedRelease | KeptRelease,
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
