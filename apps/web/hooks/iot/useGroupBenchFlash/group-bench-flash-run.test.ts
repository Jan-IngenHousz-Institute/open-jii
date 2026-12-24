import type { SettingsWrite } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import type { CheckedRelease, ReleaseCheck } from "@/hooks/iot/useBenchFlash/checked-release";
import { FirmwareFiles } from "@/hooks/iot/useBenchFlash/firmware-files";
import { checkedRelease, manifestImages } from "@/test/bench-release";
import { createFirmwareRelease } from "@/test/factories";
import type { BenchFlashFamily } from "@/util/firmware-family";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { DeviceIdentity } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { GroupBenchFlashRun } from "./group-bench-flash-run";
import type {
  BenchUnitReader,
  GroupFlashMember,
  GroupFlashRow,
  GroupRunAction,
  MemberFlashEnd,
  MemberFlashReport,
  MemberFlashed,
  MemberFlasher,
  MemberRelease,
  MemberSettingsIssuer,
  UnitReturn,
} from "./group-bench-flash-run";

function fakePort(): SerialPort {
  return {
    readable: null,
    writable: null,
    open: () => Promise.resolve(),
    close: () => Promise.resolve(),
    getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
    setSignals: () => Promise.resolve(),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
}

const V140 = createFirmwareRelease({ version: "v1.4.0" });
const V130 = createFirmwareRelease({ version: "v1.3.0" });
const DEFAULT_V130: MemberRelease = { kind: "picked", release: V130, isDefault: true };
const CHOSEN_V130: MemberRelease = { ...DEFAULT_V130, isDefault: false };

/** Any release that passed its check: the run writes it without looking inside. */
let checkedV140: CheckedRelease;

beforeAll(async () => {
  checkedV140 = await checkedRelease({
    family: "ambit",
    images: manifestImages("ambit-fw-v1.4.0.bin"),
    version: "1.4.0",
  });
});

const NOT_SIGNED: ReleaseCheck = {
  outcome: "refused",
  failure: { step: "check_release", code: "RELEASE_NOT_SIGNED", values: { version: "1.4.0" } },
};

/** An address of its own for each test unit, from the number its id ends in. */
const macOf = (id: string) => `94A9901C2B${(/\d+$/.exec(id)?.[0] ?? "0").padStart(2, "0")}`;

function member(
  deviceId: string,
  family: BenchFlashFamily = "ambit",
  overrides: Partial<GroupFlashMember> = {},
): GroupFlashMember {
  return {
    deviceId,
    serialNumber: macOf(deviceId),
    family,
    unitId: `unit-${deviceId}`,
    unitSerial: macOf(deviceId),
    source: { kind: "serial", port: fakePort() },
    release: { kind: "picked", release: V140, isDefault: true },
    reported: "1.3.0",
    storage: { kind: "declared", formats: null },
    ...overrides,
  };
}

type Script = (report: MemberFlashReport) => Promise<MemberFlashed>;

const succeeds =
  (port: SerialPort): Script =>
  (report) => {
    report.onStage("writing");
    report.onStage("restarting");
    return Promise.resolve({
      end: { kind: "succeeded", version: "1.4.0" },
      unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port }),
    });
  };

const fails: Script = (report) => {
  report.onStage("connecting");
  return Promise.resolve({
    end: {
      kind: "failed",
      reason: { code: "UNIT_MISMATCH", values: { deviceSerial: "a", reportedSerial: "b" } },
      step: "check_unit",
    },
    unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: fakePort() }),
  });
};

const losesPort: Script = (report) => {
  report.onStage("writing");
  return Promise.resolve({
    end: {
      kind: "failed",
      reason: { code: "FLASH_WRITE_FAILED", values: {} },
      step: "write",
    },
    unitReturn: Promise.resolve<UnitReturn>({ kind: "lost" }),
  });
};

/** A flasher that plays each member's script, and notes the order of everything it is asked. */
function fakeFlasher(scripts: Record<string, Script>, events: string[], refused: Set<string>) {
  let flashing = 0;
  let mostAtOnce = 0;
  const files: FirmwareFiles[] = [];

  const flasher: MemberFlasher = {
    check(target, _release, runFiles) {
      events.push(`check ${target.deviceId}`);
      files.push(runFiles);
      return Promise.resolve(
        refused.has(target.deviceId) ? NOT_SIGNED : { outcome: "passed", release: checkedV140 },
      );
    },
    async flash(target, write, report) {
      flashing += 1;
      mostAtOnce = Math.max(mostAtOnce, flashing);
      const { release } = write;
      const version = "keeps" in release ? release.keeps : release.tag;
      const image = "settings" in write ? ` with ${write.settings.held.thingName}` : "";
      events.push(`flash ${target.deviceId} ${version}${image}`);

      const script = new Map(Object.entries(scripts)).get(target.deviceId);
      if (script === undefined) throw new Error(`no script for ${target.deviceId}`);
      const result = await script(report);

      flashing -= 1;
      return result;
    },
    offer: () => undefined,
  };

  return { flasher, files, mostAtOnce: () => mostAtOnce };
}

/** The group's connections, with the units that are no longer connected. */
function fakeBench(events: string[], gone: Set<string>) {
  return {
    isConnected: (unitId: string) => !gone.has(unitId),
    close: (unitId: string) => {
      events.push(`close ${unitId}`);
      return Promise.resolve();
    },
    reopen: (unitId: string, port?: SerialPort) => {
      events.push(port === undefined ? `reopen ${unitId}` : `reopen ${unitId} on port`);
      return Promise.resolve();
    },
    remove: (unitId: string) => {
      events.push(`remove ${unitId}`);
      return Promise.resolve();
    },
  };
}

function runOver(
  members: GroupFlashMember[],
  scripts: Record<string, Script>,
  action: GroupRunAction = { kind: "flash" },
  events: string[] = [],
) {
  const gone = new Set<string>();
  const rows = new Map<string, GroupFlashRow[]>();
  const unsigned = new Set<string>();
  const { flasher, files, mostAtOnce } = fakeFlasher(scripts, events, unsigned);

  const run = new GroupBenchFlashRun({
    action,
    members,
    flasher,
    bench: fakeBench(events, gone),
    onRow: (deviceId, row) => {
      rows.set(deviceId, [...(rows.get(deviceId) ?? []), row]);
    },
  });

  return {
    run,
    events,
    files,
    gone,
    unsigned,
    rows,
    mostAtOnce,
    last: (id: string) => rows.get(id)?.at(-1),
  };
}

describe("GroupBenchFlashRun", () => {
  it("reads its releases from one set of files, so a run over many units asks for each file once", async () => {
    const run = runOver([member("a1"), member("a2")], {
      a1: succeeds(fakePort()),
      a2: succeeds(fakePort()),
    });

    await run.run.run();

    expect(run.files).toHaveLength(2);
    expect(run.files[0]).toBeInstanceOf(FirmwareFiles);
    expect(run.files[1]).toBe(run.files[0]);
  });

  it("flashes members in turn on one port each, going on past a failure and a lost unit, which it drops", async () => {
    const back = fakePort();
    const run = runOver([member("a1"), member("a2"), member("a3"), member("m1", "ambyte")], {
      a1: succeeds(back),
      a2: fails,
      a3: losesPort,
      m1: succeeds(fakePort()),
    });

    await run.run.run();

    expect(run.events).toEqual([
      "check a1",
      "close unit-a1",
      "flash a1 v1.4.0",
      "reopen unit-a1 on port",
      "check a2",
      "close unit-a2",
      "flash a2 v1.4.0",
      "reopen unit-a2 on port",
      "check a3",
      "close unit-a3",
      "flash a3 v1.4.0",
      "remove unit-a3",
      "check m1",
      "close unit-m1",
      "flash m1 v1.4.0",
      "reopen unit-m1 on port",
    ]);
    expect(run.mostAtOnce()).toBe(1);
    expect(run.last("a1")).toEqual({ kind: "succeeded", version: "1.4.0" });
    expect(run.last("a2")).toMatchObject({
      kind: "failed",
      step: "check_unit",
      reason: { code: "UNIT_MISMATCH" },
    });
    expect(run.last("a3")).toMatchObject({
      kind: "failed",
      step: "write",
      reason: { code: "FLASH_WRITE_FAILED" },
    });
    expect(run.last("m1")).toEqual({ kind: "succeeded", version: "1.4.0" });
  });

  it("ends a failed member's row before the search for its unit's port ends", async () => {
    let found: (unitReturn: UnitReturn) => void = () => undefined;
    const run = runOver([member("a1"), member("a2")], {
      a1: (report) => {
        report.onStage("connecting");
        return Promise.resolve({
          end: {
            kind: "failed",
            reason: { code: "UNIT_MISMATCH", values: { deviceSerial: "a", reportedSerial: "b" } },
            step: "check_unit",
          },
          unitReturn: new Promise<UnitReturn>((resolve) => {
            found = resolve;
          }),
        });
      },
      a2: succeeds(fakePort()),
    });

    const running = run.run.run();
    await vi.waitFor(() => {
      expect(run.last("a1")).toMatchObject({ kind: "failed", step: "check_unit" });
    });

    expect(run.events).toEqual(["check a1", "close unit-a1", "flash a1 v1.4.0"]);
    found({ kind: "port", port: fakePort() });
    await running;

    expect(run.events).toEqual([
      "check a1",
      "close unit-a1",
      "flash a1 v1.4.0",
      "reopen unit-a1 on port",
      "check a2",
      "close unit-a2",
      "flash a2 v1.4.0",
      "reopen unit-a2 on port",
    ]);
  });

  it.each<MemberFlashEnd>([
    {
      kind: "failed",
      reason: { code: "BOOTLOADER_NO_ANSWER", values: {} },
      step: "connect",
    },
    {
      kind: "failed",
      reason: { code: "RESTART_TIMEOUT", values: { seconds: 180 } },
      step: "restart",
      deviceMessage: "rst:0x15 (USB_UART_CHIP_RESET)",
    },
  ])("keeps a member failed at $step whatever its flash still reports", async (end) => {
    let search: () => void = () => undefined;
    const run = runOver([member("a1")], {
      a1: (report) =>
        Promise.resolve({
          end,
          unitReturn: new Promise<UnitReturn>((resolve) => {
            search = () => {
              report.onNeedsPerson(null);
              report.onNeedsPerson("choosePort");
              report.onStage("restarting");
              resolve({ kind: "lost" });
            };
          }),
        }),
    });

    const running = run.run.run();
    await vi.waitFor(() => {
      expect(run.last("a1")).toEqual(end);
    });
    search();
    await running;

    expect(run.last("a1")).toEqual(end);
    expect(run.events.at(-1)).toBe("remove unit-a1");
  });

  it("shows each member running with the step it is at", async () => {
    const run = runOver([member("a1")], { a1: succeeds(fakePort()) });

    await run.run.run();

    expect(run.rows.get("a1")).toEqual([
      { kind: "running", stage: "downloading", needsPerson: null },
      { kind: "running", stage: "connecting", needsPerson: null },
      { kind: "running", stage: "writing", needsPerson: null },
      { kind: "running", stage: "restarting", needsPerson: null },
      { kind: "succeeded", version: "1.4.0" },
    ]);
  });

  it("says a member needs a person while its restart check waits for the port", async () => {
    const run = runOver([member("a1")], {
      a1: (report) => {
        report.onStage("restarting");
        report.onNeedsPerson("choosePort");
        return succeeds(fakePort())(report);
      },
    });

    await run.run.run();

    expect(run.rows.get("a1")).toContainEqual({
      kind: "running",
      stage: "restarting",
      needsPerson: "choosePort",
    });
  });

  it("skips a member already on the picked release, by the version its unit reported", async () => {
    const run = runOver([member("a1", "ambit", { release: DEFAULT_V130, reported: "1.3.0" })], {});

    await run.run.run();

    expect(run.events).toEqual([]);
    expect(run.last("a1")).toEqual({
      kind: "skipped",
      reason: { code: "ALREADY_ON_RELEASE", values: { version: "v1.3.0" } },
    });
  });

  it("skips a member whose unit runs a newer release than the one picked", async () => {
    const run = runOver([member("a1", "ambit", { release: CHOSEN_V130, reported: "1.4.0" })], {});

    await run.run.run();

    expect(run.events).toEqual([]);
    expect(run.last("a1")).toEqual({
      kind: "skipped",
      reason: { code: "RELEASE_OLDER_THAN_UNIT", values: { version: "v1.3.0", running: "1.4.0" } },
    });
  });

  it("flashes the release onto a unit on a developer build of the same numbers", async () => {
    const run = runOver([member("a1", "ambit", { reported: "1.4.0-2-gabc123-dirty" })], {
      a1: succeeds(fakePort()),
    });

    await run.run.run();

    expect(run.last("a1")).toEqual({ kind: "succeeded", version: "1.4.0" });
  });

  it("hands an Ambyte's older release a person picked to the check, which knows what the image stores", async () => {
    const older = member("y1", "ambyte", { release: CHOSEN_V130, reported: "1.4.0" });
    const run = runOver([older], {});
    run.unsigned.add("y1");

    await run.run.run();

    expect(run.events).toEqual(["check y1"]);
  });

  it("skips an Ambyte for an older release nobody picked", async () => {
    const newer = member("y1", "ambyte", { release: DEFAULT_V130, reported: "1.4.0" });
    const run = runOver([newer], {});

    await run.run.run();

    expect(run.events).toEqual([]);
    expect(run.last("y1")).toEqual({
      kind: "skipped",
      reason: { code: "RELEASE_OLDER_THAN_UNIT", values: { version: "v1.3.0", running: "1.4.0" } },
    });
  });

  it("says a unit goes back only for an older release it takes, in either action", () => {
    const goesBack = { running: "1.4.0", version: "v1.3.0" };
    const back = member("y1", "ambyte", { release: CHOSEN_V130, reported: "1.4.0" });
    const forward = member("y2", "ambyte", { reported: "1.3.0" });

    expect(GroupBenchFlashRun.flashTurnOf(back)).toEqual({
      kind: "write",
      release: V130,
      goesBack,
    });
    expect(GroupBenchFlashRun.credentialsTurnOf(back)).toEqual({
      kind: "write",
      release: V130,
      goesBack,
    });
    expect(GroupBenchFlashRun.flashTurnOf(forward)).toEqual({ kind: "write", release: V140 });
  });

  it("ends a member whose release is refused before its port is taken, and goes on", async () => {
    const run = runOver([member("a1"), member("a2")], { a2: succeeds(fakePort()) });
    run.unsigned.add("a1");

    await run.run.run();

    expect(run.events).toEqual([
      "check a1",
      "check a2",
      "close unit-a2",
      "flash a2 v1.4.0",
      "reopen unit-a2 on port",
    ]);
    expect(run.last("a1")).toEqual({
      kind: "failed",
      step: "check_release",
      reason: { code: "RELEASE_NOT_SIGNED", values: { version: "1.4.0" } },
    });
  });

  it("skips a member whose family has no release picked", async () => {
    const run = runOver([member("a1", "ambit", { release: { kind: "none" } })], {});

    await run.run.run();

    expect(run.events).toEqual([]);
    expect(run.last("a1")).toEqual({
      kind: "skipped",
      reason: { code: "NO_RELEASE_PICKED", values: { productName: "Ambit" } },
    });
  });

  it("skips a member whose unit was unplugged while it waited, and goes on to the next", async () => {
    const run = runOver([member("a1"), member("a2"), member("a3")], {
      a1: (report) => {
        run.gone.add("unit-a2");
        return succeeds(fakePort())(report);
      },
      a3: succeeds(fakePort()),
    });

    await run.run.run();

    expect(run.last("a2")).toEqual({
      kind: "skipped",
      reason: { code: "UNIT_NOT_CONNECTED", values: {} },
    });
    expect(run.events).not.toContain("flash a2 v1.4.0");
    expect(run.events).not.toContain("close unit-a2");
    expect(run.last("a3")).toEqual({ kind: "succeeded", version: "1.4.0" });
  });

  it("skips a member whose family's releases could not be read, saying so", async () => {
    const run = runOver([member("a1", "ambit", { release: { kind: "unread" } })], {});

    await run.run.run();

    expect(run.events).toEqual([]);
    expect(run.last("a1")).toEqual({
      kind: "skipped",
      reason: { code: "RELEASES_NOT_READ", values: { productName: "Ambit" } },
    });
  });

  it("lets the running member finish on Stop after this device, and leaves the rest waiting", async () => {
    let finish: (() => void) | undefined;
    const run = runOver([member("a1"), member("a2"), member("a3")], {
      a1: (report) =>
        new Promise((resolve) => {
          finish = () => {
            resolve(succeeds(fakePort())(report));
          };
        }),
      a2: succeeds(fakePort()),
      a3: succeeds(fakePort()),
    });

    const running = run.run.run();
    await vi.waitFor(() => {
      expect(finish).toBeDefined();
    });
    run.run.stopAfterCurrent();
    finish?.();
    await running;

    expect(run.last("a1")).toEqual({ kind: "succeeded", version: "1.4.0" });
    expect(run.rows.has("a2")).toBe(false);
    expect(run.rows.has("a3")).toBe(false);
    expect(run.events).toEqual([
      "check a1",
      "close unit-a1",
      "flash a1 v1.4.0",
      "reopen unit-a1 on port",
    ]);
  });

  it("opens a mock unit's connection again on its own source", async () => {
    const run = runOver(
      [member("a1", "ambit", { source: { kind: "mock", index: 1, family: "ambit" } })],
      {
        a1: () =>
          Promise.resolve({
            end: { kind: "succeeded", version: "v1.4.0" },
            unitReturn: Promise.resolve<UnitReturn>({ kind: "source" }),
          }),
      },
    );

    await run.run.run();

    expect(run.events).toEqual(["check a1", "close unit-a1", "flash a1 v1.4.0", "reopen unit-a1"]);
  });
});

function settingsFor(deviceId: string): SettingsWrite {
  return {
    held: {
      thingName: `ambyte_${deviceId}`,
      issuedWriteId: `write-${deviceId}`,
      networkName: "JII-Field",
      image: { name: "settings", offset: 0x9000, data: new Uint8Array([1, 2, 3]) },
    },
    record: { start: () => Promise.resolve(), finish: () => Promise.resolve() },
  };
}

/** Issues each member's image, or refuses the ones named, noting whether an image was held then. */
function fakeIssuer(events: string[], refused = new Set<string>()) {
  const calls: string[] = [];
  const holding: boolean[] = [];
  const state: { run?: GroupBenchFlashRun } = {};

  const issuer: MemberSettingsIssuer = {
    issue(target, firmwareVersion) {
      calls.push(target.deviceId);
      holding.push(state.run?.holdsImage ?? false);
      events.push(`issue ${target.deviceId} ${firmwareVersion}`);

      if (refused.has(target.deviceId)) {
        return Promise.resolve({
          kind: "refused",
          reason: { code: "EXPERIMENT_ARCHIVED", values: { experimentName: "Old trial" } },
        });
      }
      return Promise.resolve({ kind: "issued", settings: settingsFor(target.deviceId) });
    },
  };

  return { issuer, calls, holding, state };
}

function credentialsRunOver(
  members: GroupFlashMember[],
  scripts: Record<string, Script>,
  refused?: Set<string>,
) {
  const events: string[] = [];
  const issue = fakeIssuer(events, refused);
  /** What a unit names when asked again, for one that no longer names its member's serial. */
  const asked = new Map<string, () => string | undefined>();
  const units: BenchUnitReader = {
    readSerial: (unitId) => {
      const answer = asked.get(unitId) ?? (() => macOf(unitId));
      return Promise.resolve(answer());
    },
  };
  const action: GroupRunAction = { kind: "credentials", issuer: issue.issuer, units };
  const run = runOver(members, scripts, action, events);
  issue.state.run = run.run;

  return { ...run, issue, asked };
}

function ambyte(deviceId: string, overrides: Partial<GroupFlashMember> = {}): GroupFlashMember {
  return member(deviceId, "ambyte", overrides);
}

describe("GroupBenchFlashRun over Credentials", () => {
  it("issues each member's image just before its flash, and holds none once its turn ends", async () => {
    const holdsDuringFlash: boolean[] = [];
    const flashes =
      (port: SerialPort): Script =>
      (report) => {
        holdsDuringFlash.push(run.run.holdsImage);
        return succeeds(port)(report);
      };
    const run = credentialsRunOver([ambyte("y1"), ambyte("y2"), ambyte("y3")], {
      y1: flashes(fakePort()),
      y2: fails,
      y3: flashes(fakePort()),
    });

    await run.run.run();

    expect(run.events).toEqual([
      "check y1",
      "issue y1 v1.4.0",
      "close unit-y1",
      "flash y1 v1.4.0 with ambyte_y1",
      "reopen unit-y1 on port",
      "check y2",
      "issue y2 v1.4.0",
      "close unit-y2",
      "flash y2 v1.4.0 with ambyte_y2",
      "reopen unit-y2 on port",
      "check y3",
      "issue y3 v1.4.0",
      "close unit-y3",
      "flash y3 v1.4.0 with ambyte_y3",
      "reopen unit-y3 on port",
    ]);
    expect(holdsDuringFlash).toEqual([true, true]);
    expect(run.issue.calls).toEqual(["y1", "y2", "y3"]);
    expect(run.issue.holding).toEqual([false, false, false]);
    expect(run.run.holdsImage).toBe(false);
    expect(run.rows.get("y2")?.slice(0, 2)).toEqual([
      { kind: "running", stage: "downloading", needsPerson: null },
      { kind: "running", stage: "issuing", needsPerson: null },
    ]);
    expect(run.last("y2")).toMatchObject({ kind: "failed", step: "check_unit" });
  });

  it("writes the image to a member already on the picked release", async () => {
    const run = credentialsRunOver([ambyte("y1", { reported: "1.4.0" })], {
      y1: succeeds(fakePort()),
    });

    await run.run.run();

    expect(run.events).toContain("flash y1 v1.4.0 with ambyte_y1");
    expect(run.last("y1")).toEqual({ kind: "succeeded", version: "1.4.0" });
  });

  it("writes the image alone over the release a unit runs, and skips a unit that names none", async () => {
    const run = credentialsRunOver(
      [
        ambyte("y1", { release: { kind: "running" }, reported: "1.3.0" }),
        ambyte("y2", { release: { kind: "running" }, reported: undefined }),
      ],
      { y1: succeeds(fakePort()) },
    );

    await run.run.run();

    expect(run.events).toEqual([
      "issue y1 1.3.0",
      "close unit-y1",
      "flash y1 1.3.0 with ambyte_y1",
      "reopen unit-y1 on port",
    ]);
    expect(run.issue.calls).toEqual(["y1"]);
    expect(run.last("y2")).toEqual({
      kind: "skipped",
      reason: { code: "UNIT_NAMES_NO_FIRMWARE", values: {} },
    });
  });

  it("issues nothing for a member whose unit runs a newer release than the default", async () => {
    const run = credentialsRunOver(
      [ambyte("y1", { release: DEFAULT_V130, reported: "1.4.0" })],
      {},
    );

    await run.run.run();

    expect(run.issue.calls).toEqual([]);
    expect(run.last("y1")).toMatchObject({
      kind: "skipped",
      reason: { code: "RELEASE_OLDER_THAN_UNIT" },
    });
  });

  it("issues nothing for a member registered under a typed serial, whichever unit answers", async () => {
    const run = credentialsRunOver([ambyte("y1", { serialNumber: "AMB-07" }), ambyte("y2")], {
      y2: succeeds(fakePort()),
    });

    await run.run.run();

    expect(run.issue.calls).toEqual(["y2"]);
    expect(run.last("y1")).toEqual({
      kind: "failed",
      reason: { code: "UNIT_NOT_COMPARABLE", values: { deviceSerial: "AMB-07" } },
      step: "check_unit",
    });
  });

  it("issues nothing for a member whose release is refused, so its certificate stays", async () => {
    const run = credentialsRunOver([ambyte("y1"), ambyte("y2")], { y2: succeeds(fakePort()) });
    run.unsigned.add("y1");

    await run.run.run();

    expect(run.issue.calls).toEqual(["y2"]);
    expect(run.events.slice(0, 2)).toEqual(["check y1", "check y2"]);
    expect(run.last("y1")).toMatchObject({
      kind: "failed",
      step: "check_release",
      reason: { code: "RELEASE_NOT_SIGNED" },
    });
    expect(run.last("y2")).toEqual({ kind: "succeeded", version: "1.4.0" });
  });

  it("issues nothing for a member whose unit was swapped, fell silent or was unplugged during the release check", async () => {
    const run = credentialsRunOver([ambyte("y1"), ambyte("y2"), ambyte("y3"), ambyte("y4")], {
      y4: succeeds(fakePort()),
    });
    run.asked.set("unit-y1", () => macOf("y9"));
    run.asked.set("unit-y2", () => undefined);
    run.asked.set("unit-y3", () => {
      run.gone.add("unit-y3");
      return undefined;
    });

    await run.run.run();

    expect(run.issue.calls).toEqual(["y4"]);
    expect(run.events.slice(0, 5)).toEqual([
      "check y1",
      "check y2",
      "check y3",
      "check y4",
      "issue y4 v1.4.0",
    ]);
    expect(run.last("y1")).toEqual({
      kind: "failed",
      reason: {
        code: "UNIT_MISMATCH",
        values: { deviceSerial: macOf("y1"), reportedSerial: macOf("y9") },
      },
      step: "check_unit",
    });
    expect(run.last("y2")).toEqual({
      kind: "failed",
      reason: { code: "UNIT_SILENT", values: {} },
      step: "check_unit",
    });
    expect(run.last("y3")).toEqual({
      kind: "skipped",
      reason: { code: "UNIT_NOT_CONNECTED", values: {} },
    });
    expect(run.last("y4")).toEqual({ kind: "succeeded", version: "1.4.0" });
  });

  it("fails a member the platform refuses at the issue step, touching no port, and goes on", async () => {
    const run = credentialsRunOver(
      [ambyte("y1"), ambyte("y2")],
      { y2: succeeds(fakePort()) },
      new Set(["y1"]),
    );

    await run.run.run();

    expect(run.events).toEqual([
      "check y1",
      "issue y1 v1.4.0",
      "check y2",
      "issue y2 v1.4.0",
      "close unit-y2",
      "flash y2 v1.4.0 with ambyte_y2",
      "reopen unit-y2 on port",
    ]);
    expect(run.last("y1")).toEqual({
      kind: "failed",
      step: "issue",
      reason: { code: "EXPERIMENT_ARCHIVED", values: { experimentName: "Old trial" } },
    });
    expect(run.run.holdsImage).toBe(false);
  });

  it("issues nothing for a skipped member, nor for the ones left waiting on Stop after this device", async () => {
    let finish: (() => void) | undefined;
    const run = credentialsRunOver(
      [ambyte("y1", { release: { kind: "none" } }), ambyte("y2"), ambyte("y3"), ambyte("y4")],
      {
        y2: (report) =>
          new Promise((resolve) => {
            finish = () => {
              resolve(succeeds(fakePort())(report));
            };
          }),
        y3: succeeds(fakePort()),
        y4: succeeds(fakePort()),
      },
    );

    const running = run.run.run();
    await vi.waitFor(() => {
      expect(finish).toBeDefined();
    });
    run.run.stopAfterCurrent();
    finish?.();
    await running;

    expect(run.issue.calls).toEqual(["y2"]);
    expect(run.last("y1")).toMatchObject({
      kind: "skipped",
      reason: { code: "NO_RELEASE_PICKED" },
    });
    expect(run.last("y2")).toEqual({ kind: "succeeded", version: "1.4.0" });
    expect(run.rows.has("y3")).toBe(false);
    expect(run.rows.has("y4")).toBe(false);
    expect(run.run.holdsImage).toBe(false);
  });

  it("does not take the release a unit runs as a pick on Flash", async () => {
    const run = runOver([ambyte("y1", { release: { kind: "running" } })], {});

    await run.run.run();

    expect(run.events).toEqual([]);
    expect(run.last("y1")).toEqual({
      kind: "skipped",
      reason: { code: "NO_RELEASE_PICKED", values: { productName: "Ambyte" } },
    });
  });
});

describe("GroupBenchFlashRun.firmwareOf", () => {
  it("carries the whole version a unit printed, and what an Ambyte declares it stores", () => {
    const storage = { readable: [1], written: 1, fallback: 1 };
    const ambyteStoring = (declared?: DeviceIdentity["storage"]) =>
      GroupBenchFlashRun.firmwareOf({
        family: "ambyte",
        firmwareVersion: "2.25.1",
        storage: declared,
        raw: {},
      });

    expect(
      GroupBenchFlashRun.firmwareOf({
        family: "ambit",
        firmwareVersion: "1.4.0",
        firmwareBuild: "1.4.0-2-gabc123-dirty",
        raw: {},
      }),
    ).toEqual({ reported: "1.4.0-2-gabc123-dirty", storage: { kind: "unknown" } });
    expect(ambyteStoring(storage)).toEqual({
      reported: "2.25.1",
      storage: { kind: "declared", formats: storage },
    });
    expect(ambyteStoring(null).storage).toEqual({ kind: "declared", formats: null });
    expect(ambyteStoring().storage).toEqual({ kind: "unknown" });
  });
});
