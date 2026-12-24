import type {
  MemberFlashReport,
  MemberFlashed,
  UnitReturn,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type { BenchUnit } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import { manifestImages, releasesNotFound } from "@/test/bench-release";
import {
  createCapabilities,
  createDeviceGroupDetail,
  createDeviceGroupMember,
  createFirmwareRelease,
  createFlashAction,
  createIotDeviceDetail,
  readOnlyCapabilities,
} from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, waitFor, within } from "@/test/test-utils";
import type * as FirmwareFamilyModule from "@/util/firmware-family";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { useParams } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ResourceCapabilities } from "@repo/api/domains/authorization/capabilities.schema";
import type { FlashAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import type { FirmwareRelease } from "@repo/api/domains/iot/firmware/iot-firmware.schema";
import { GenericDeviceDriver, isSensorFamily } from "@repo/iot";
import type { SerialPort } from "@repo/iot/transport/web";

import { GroupBenchContent } from "./group-bench-content";

type Script = (report: MemberFlashReport) => Promise<MemberFlashed>;

const events = vi.hoisted(() => new Array<string>());

const bench = vi.hoisted(() => ({
  units: new Array<BenchUnit>(),
  isPicking: false,
  pickError: null,
  isConnected: (unitId: string) =>
    bench.units.some((unit) => unit.id === unitId && unit.state.kind === "connected"),
  connect: vi.fn(),
  close: vi.fn((unitId: string) => {
    events.push(`close ${unitId}`);
    return Promise.resolve();
  }),
  reopen: vi.fn((unitId: string, port?: unknown) => {
    events.push(port === undefined ? `reopen ${unitId}` : `reopen ${unitId} on port`);
    return Promise.resolve();
  }),
  remove: vi.fn((unitId: string) => {
    events.push(`remove ${unitId}`);
    return Promise.resolve();
  }),
  reconnectKnown: vi.fn(),
}));

vi.mock("@/hooks/iot/useIotGroupConnections/useIotGroupConnections", () => ({
  useIotGroupConnections: () => bench,
}));

/** A fake flasher: each member's script decides how its flash ends. */
const flasher = vi.hoisted(() => {
  const state: {
    scripts: Map<string, Script>;
    offered: unknown[];
    unitSerials: unknown[];
    onOffer?: () => void;
  } = { scripts: new Map(), offered: [], unitSerials: [] };
  return state;
});

vi.mock("@/hooks/iot/useGroupBenchFlash/bench-member-flasher", () => ({
  BenchMemberFlasher: class {
    /** Passes any release: what the check refuses is proven in its own tests. */
    check(_member: unknown, { version }: { version: string }) {
      return Promise.resolve({ outcome: "passed", release: { tag: version, version } });
    }
    flash(
      member: { deviceId: string; unitSerial?: string },
      { release }: { release: { version: string } },
      report: MemberFlashReport,
    ) {
      events.push(`flash ${member.deviceId} ${release.version}`);
      flasher.unitSerials.push(member.unitSerial);
      const script = flasher.scripts.get(member.deviceId);
      if (script === undefined) throw new Error(`no script for ${member.deviceId}`);
      return script(report);
    }
    offer(port: unknown) {
      flasher.offered.push(port);
      flasher.onOffer?.();
    }
  },
}));

const switchedOn = vi.hoisted(() => ({ families: ["minipar", "ambit", "ambyte"] }));

// Lets a test leave out a family whose bench flash is not switched on yet.
vi.mock("@/util/firmware-family", async (importOriginal) => {
  const actual = await importOriginal<typeof FirmwareFamilyModule>();
  return {
    ...actual,
    isBenchFlashFamily: (family: string) => switchedOn.families.includes(family),
  };
});

const GROUP_ID = "11111111-1111-4111-8111-111111111111";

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

function unitFor(member: IotDeviceGroupMember, firmwareVersion?: string): BenchUnit {
  const family = member.deviceType;
  if (!isSensorFamily(family)) {
    throw new Error(`A ${family} is never connected at the bench`);
  }

  return {
    id: `unit-${member.name ?? member.deviceId}`,
    link: "usb",
    source: { kind: "mock", index: 1, family: "ambit" },
    state: {
      kind: "connected",
      family,
      identity: { family, deviceId: member.serialNumber, firmwareVersion, raw: {} },
      serial: member.serialNumber,
      driver: new GenericDeviceDriver(),
    },
  };
}

function ambit(name: string, index: number) {
  return createDeviceGroupMember({
    name,
    deviceType: "ambit",
    serialNumber: `94:A9:90:1C:2B:0${index}`,
  });
}

const succeeds: Script = (report) => {
  report.onStage("writing");
  report.onStage("restarting");
  return Promise.resolve({
    end: { kind: "succeeded", version: "1.4.0" },
    unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: fakePort() }),
  });
};

const failsUnitCheck: Script = (report) => {
  report.onStage("connecting");
  return Promise.resolve({
    end: {
      kind: "failed",
      reason: {
        code: "UNIT_MISMATCH",
        values: { deviceSerial: "94A9901C2B02", reportedSerial: "94a9901c2bff" },
      },
      step: "check_unit",
      isUnrecorded: true,
    },
    unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: fakePort() }),
  });
};

const losesPort: Script = (report) => {
  report.onStage("writing");
  return Promise.resolve({
    end: { kind: "failed", reason: { code: "FLASH_WRITE_FAILED", values: {} }, step: "write" },
    unitReturn: Promise.resolve<UnitReturn>({ kind: "lost" }),
  });
};

/** A flash that runs until the test lets it finish. */
function held() {
  let finish: () => void = () => undefined;
  const script: Script = (report) =>
    new Promise((resolve) => {
      finish = () => {
        resolve(succeeds(report));
      };
    });
  return { script, finish: () => finish() };
}

interface Bench {
  members: IotDeviceGroupMember[];
  units: BenchUnit[];
  access?: ReadonlyMap<string, ResourceCapabilities>;
  releases?: Partial<Record<string, FirmwareRelease[]>>;
  latest?: ReadonlyMap<string, FlashAction>;
}

function mountBench({
  members,
  units,
  access = new Map(),
  releases = {},
  latest = new Map(),
}: Bench) {
  bench.units = units;
  server.mount(contract.iot.getIotDeviceGroup, { body: createDeviceGroupDetail({ id: GROUP_ID }) });
  const memberReads = server.mount(contract.iot.listIotDeviceGroupMembers, { body: members });
  server.mount(contract.iot.getIotDevice, {
    body: (call: SpyCall) => {
      const id = String(call.params.deviceId);
      return createIotDeviceDetail({ id, capabilities: access.get(id) ?? createCapabilities() });
    },
  });
  server.mount(contract.iot.listIotFirmwareReleases, {
    body: (call: SpyCall) => ({
      releases: new Map(Object.entries(releases)).get(String(call.params.family)) ?? [
        createFirmwareRelease({ version: "v1.4.0" }),
      ],
    }),
  });
  const latestReads = server.mount(contract.iot.listIotDeviceGroupLatestActions, {
    body: [...latest.values()],
  });

  return { memberReads, latestReads };
}

function devicesList() {
  return within(screen.getByRole("list", { name: "iot.groups.bench.flash.devicesTitle" }));
}

async function resultsRow(label: string) {
  const list = await screen.findByRole("list", { name: "iot.groups.bench.flash.resultsTitle" });
  const row = within(list)
    .getAllByRole("listitem")
    .find((item) => within(item).queryByText(label) !== null);
  if (row === undefined) throw new Error(`${label} has no results row`);
  return row;
}

function deviceRow(label: string) {
  const row = devicesList()
    .getAllByRole("listitem")
    .find((item) => within(item).queryByText(label) !== null);
  if (row === undefined) throw new Error(`${label} is not listed for Flash`);
  return row;
}

const AMBYTE_V140 = createFirmwareRelease({
  version: "v1.4.0",
  assets: [
    {
      name: "ambyte-iot-v1.4.0.zip",
      sizeBytes: 1024,
      downloadUrl: "https://example.org/ambyte-iot-v1.4.0.zip",
    },
  ],
});

const requestPort = vi.fn<() => Promise<SerialPort>>();

describe("GroupBenchFlash", () => {
  beforeEach(() => {
    vi.mocked(useParams).mockReturnValue({ groupId: GROUP_ID });
    events.length = 0;
    flasher.scripts.clear();
    flasher.offered.length = 0;
    flasher.unitSerials.length = 0;
    flasher.onOffer = undefined;
    switchedOn.families = ["minipar", "ambit", "ambyte"];
    bench.close.mockClear();
    bench.reopen.mockClear();
    requestPort.mockReset();
    vi.stubGlobal("navigator", { ...navigator, serial: { requestPort, getPorts: vi.fn() } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("says why Flash leaves out a MultispeQ, a generic device, a family not switched on and a device the operator cannot flash", async () => {
    switchedOn.families = ["ambit"];
    const leaf = ambit("Leaf 1", 1);
    const viewOnly = ambit("Leaf 2", 2);
    const par = createDeviceGroupMember({ name: "PAR 1", deviceType: "minipar" });
    const multispeq = createDeviceGroupMember({
      name: "MultispeQ 1",
      deviceType: "multispeq",
      serialNumber: "AA:BB:CC:DD:EE:FF",
    });
    const board = createDeviceGroupMember({
      name: "Board",
      deviceType: "generic",
      serialNumber: "GEN-1",
    });
    const away = ambit("Leaf 3", 3);
    mountBench({
      members: [leaf, viewOnly, par, multispeq, board, away],
      units: [leaf, viewOnly, par, multispeq, board].map((member) => unitFor(member)),
      access: new Map([[viewOnly.deviceId, readOnlyCapabilities]]),
    });

    render(<GroupBenchContent />);

    await waitFor(() => {
      expect(within(deviceRow("Leaf 2")).getByText(/flashUnit\.mayNotFlash/)).toBeInTheDocument();
    });
    expect(within(deviceRow("Leaf 1")).getByText("iot.groups.bench.flash.reaches")).toBeVisible();
    expect(
      within(deviceRow("PAR 1")).getByText(
        "iot.groups.bench.flash.ineligible.notSwitchedOn:MiniPAR",
      ),
    ).toBeVisible();
    expect(
      within(deviceRow("MultispeQ 1")).getByText(
        "iot.groups.bench.flash.ineligible.twoStageUpdater",
      ),
    ).toBeVisible();
    expect(
      within(deviceRow("Board")).getByText("iot.groups.bench.flash.ineligible.noFirmware"),
    ).toBeVisible();
    for (const left of ["Leaf 2", "PAR 1", "MultispeQ 1", "Board"]) {
      expect(within(deviceRow(left)).getByText("iot.groups.bench.flash.notFlashed")).toBeVisible();
    }
    expect(
      within(deviceRow("Leaf 1")).queryByText("iot.groups.bench.flash.notFlashed"),
    ).not.toBeInTheDocument();
    expect(devicesList().queryByText("Leaf 3")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "iot.groups.bench.flash.start:1" })).toBeEnabled();
  });

  it("says it is still checking the operator's access to a member", async () => {
    const leaf = ambit("Leaf 1", 1);
    mountBench({ members: [leaf], units: [unitFor(leaf)] });
    server.mount(contract.iot.getIotDevice, {
      body: createIotDeviceDetail({ id: leaf.deviceId }),
      delay: "infinite",
    });

    render(<GroupBenchContent />);

    const row = await waitFor(() => deviceRow("Leaf 1"));
    expect(within(row).getByText("iot.groups.bench.flash.checking")).toBeVisible();
    expect(within(row).getByText("iot.groups.bench.flash.ineligible.readingAccess")).toBeVisible();
  });

  it("says a member whose device the operator may not open cannot be flashed, and flashes the rest", async () => {
    const [leaf, hidden] = [ambit("Leaf 1", 1), ambit("Leaf 2", 2)];
    mountBench({ members: [leaf, hidden], units: [unitFor(leaf), unitFor(hidden)] });
    server.use(
      http.get(`${API_URL}/api/v1/devices/${hidden.deviceId}`, () =>
        HttpResponse.json({ code: "FORBIDDEN", message: "Forbidden" }, { status: 403 }),
      ),
    );

    render(<GroupBenchContent />);

    await waitFor(() => {
      expect(
        within(deviceRow("Leaf 2")).getByText("iot.devices.flashUnit.mayNotFlash:Leaf 2"),
      ).toBeVisible();
    });
    expect(
      within(deviceRow("Leaf 2")).getByText("iot.groups.bench.flash.notFlashed"),
    ).toBeVisible();
    expect(within(deviceRow("Leaf 2")).queryByRole("button")).not.toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "iot.groups.bench.flash.start:1" }),
    ).toBeEnabled();
  });

  it("asks again for a member whose device could not be read", async () => {
    const leaf = ambit("Leaf 1", 1);
    mountBench({ members: [leaf], units: [unitFor(leaf)] });
    server.mount(contract.iot.getIotDevice, { status: 500, body: {} });
    render(<GroupBenchContent />);

    await waitFor(() => {
      expect(
        within(deviceRow("Leaf 1")).getByText("iot.groups.bench.flash.ineligible.accessNotRead"),
      ).toBeVisible();
    });
    server.mount(contract.iot.getIotDevice, {
      body: createIotDeviceDetail({ id: leaf.deviceId, capabilities: createCapabilities() }),
    });
    await userEvent
      .setup()
      .click(within(deviceRow("Leaf 1")).getByRole("button", { name: "iot.onboarding.retry" }));

    await waitFor(() => {
      expect(within(deviceRow("Leaf 1")).getByText("iot.groups.bench.flash.reaches")).toBeVisible();
    });
  });

  it("hands the flash the address each unit named, whichever way it was read", async () => {
    const leaf = ambit("Leaf 1", 1);
    const unit = unitFor(leaf);
    if (unit.state.kind === "connected") {
      unit.state.identity = { family: "ambit", raw: {} };
      unit.state.serial = "94:a9:90:1c:2b:01";
    }
    mountBench({ members: [leaf], units: [unit] });
    flasher.scripts.set(leaf.deviceId, succeeds);

    render(<GroupBenchContent />);
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:1" }));

    await resultsRow("Leaf 1");
    expect(flasher.unitSerials).toEqual(["94:a9:90:1c:2b:01"]);
  });

  it("flashes the members of two families in turn, going on past a failure and an unplug", async () => {
    const [first, second, third] = [ambit("Leaf 1", 1), ambit("Leaf 2", 2), ambit("Leaf 3", 3)];
    const par = createDeviceGroupMember({ name: "PAR 1", deviceType: "minipar" });
    const multispeq = createDeviceGroupMember({
      name: "MultispeQ 1",
      deviceType: "multispeq",
      serialNumber: "AA:BB:CC:DD:EE:FF",
    });
    const board = createDeviceGroupMember({ name: "Board", deviceType: "generic" });
    const members = [first, second, third, par, multispeq, board];
    mountBench({
      members,
      units: members.map((member) => unitFor(member)),
      releases: {
        minipar: [
          createFirmwareRelease({
            version: "v2.0.0",
            assets: ["manifest.json", ...Object.keys(manifestImages("minipar-fw-v2.0.0.bin"))].map(
              (name) => ({ name, sizeBytes: 1024, downloadUrl: `https://example.org/${name}` }),
            ),
          }),
        ],
      },
    });
    flasher.scripts.set(first.deviceId, succeeds);
    flasher.scripts.set(second.deviceId, failsUnitCheck);
    flasher.scripts.set(third.deviceId, losesPort);
    flasher.scripts.set(par.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:4" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "iot.groups.bench.flash.start:4" })).toBeEnabled();
    });
    expect(events).toEqual([
      "close unit-Leaf 1",
      `flash ${first.deviceId} v1.4.0`,
      "reopen unit-Leaf 1 on port",
      "close unit-Leaf 2",
      `flash ${second.deviceId} v1.4.0`,
      "reopen unit-Leaf 2 on port",
      "close unit-Leaf 3",
      `flash ${third.deviceId} v1.4.0`,
      "remove unit-Leaf 3",
      "close unit-PAR 1",
      `flash ${par.deviceId} v2.0.0`,
      "reopen unit-PAR 1 on port",
    ]);

    const succeeded = await resultsRow("Leaf 1");
    expect(within(succeeded).getByText("iot.groups.bench.flash.row.succeeded")).toBeVisible();
    expect(within(succeeded).getByText("iot.groups.bench.flash.row.runs:1.4.0")).toBeVisible();

    const mismatch = await resultsRow("Leaf 2");
    expect(within(mismatch).getByText("iot.groups.bench.flash.row.failed")).toBeVisible();
    expect(mismatch).toHaveTextContent(
      "iot.devices.firmware.flashes.stoppedBeforeWriting:iot.devices.firmware.flashes.step.check_unit",
    );
    expect(mismatch).toHaveTextContent("errors.reason.UNIT_MISMATCH:94A9901C2B02:94a9901c2bff");
    expect(mismatch).toHaveTextContent("iot.devices.firmware.flashes.notRecorded");

    const unplugged = await resultsRow("Leaf 3");
    expect(unplugged).toHaveTextContent("iot.devices.firmware.flashes.step.write");
    expect(unplugged).toHaveTextContent("errors.reason.FLASH_WRITE_FAILED");
    expect(unplugged).not.toHaveTextContent("iot.devices.firmware.flashes.notRecorded");

    expect(
      within(await resultsRow("PAR 1")).getByText("iot.groups.bench.flash.row.succeeded"),
    ).toBeVisible();
    const results = within(
      screen.getByRole("list", { name: "iot.groups.bench.flash.resultsTitle" }),
    );
    expect(results.queryByText("MultispeQ 1")).not.toBeInTheDocument();
    expect(results.queryByText("Board")).not.toBeInTheDocument();
    expect(requestPort).not.toHaveBeenCalled();
  });

  it("lets the running device finish on Stop after this device, and leaves the rest waiting", async () => {
    const [first, second, third] = [ambit("Leaf 1", 1), ambit("Leaf 2", 2), ambit("Leaf 3", 3)];
    const leaves = [first, second, third];
    mountBench({ members: leaves, units: leaves.map((member) => unitFor(member)) });
    const running = held();
    flasher.scripts.set(first.deviceId, running.script);
    flasher.scripts.set(second.deviceId, succeeds);
    flasher.scripts.set(third.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:3" }));
    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.stop" }));
    expect(screen.getByRole("button", { name: "iot.groups.bench.flash.stopping" })).toBeDisabled();
    running.finish();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "iot.groups.bench.flash.start:3" })).toBeEnabled();
    });
    expect(
      within(await resultsRow("Leaf 1")).getByText("iot.groups.bench.flash.row.succeeded"),
    ).toBeVisible();
    expect(
      within(await resultsRow("Leaf 2")).getByText("iot.groups.bench.flash.row.waiting"),
    ).toBeVisible();
    expect(
      within(await resultsRow("Leaf 3")).getByText("iot.groups.bench.flash.row.waiting"),
    ).toBeVisible();
    expect(events.filter((event) => event.startsWith("flash"))).toHaveLength(1);
  });

  it("skips a device whose unit was unplugged while it waited, and flashes the next", async () => {
    const [first, second, third] = [ambit("Leaf 1", 1), ambit("Leaf 2", 2), ambit("Leaf 3", 3)];
    const leaves = [first, second, third];
    mountBench({ members: leaves, units: leaves.map((member) => unitFor(member)) });
    const running = held();
    flasher.scripts.set(first.deviceId, running.script);
    flasher.scripts.set(third.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:3" }));
    bench.units = bench.units.filter((unit) => unit.id !== "unit-Leaf 2");
    running.finish();

    await waitFor(() => {
      expect(events).toContain(`flash ${third.deviceId} v1.4.0`);
    });
    const skipped = await resultsRow("Leaf 2");
    expect(within(skipped).getByText("iot.groups.bench.flash.row.skipped")).toBeVisible();
    expect(skipped).toHaveTextContent("errors.reason.UNIT_NOT_CONNECTED");
    expect(events).not.toContain(`flash ${second.deviceId} v1.4.0`);
    expect(events).not.toContain("close unit-Leaf 2");
    expect(requestPort).not.toHaveBeenCalled();
  });

  it("pauses connecting while Flash runs, and resumes once the run ends or stops", async () => {
    const [first, second] = [ambit("Leaf 1", 1), ambit("Leaf 2", 2)];
    const board = createDeviceGroupMember({ name: "Board 1", deviceType: "generic" });
    const stuck: BenchUnit = {
      id: "unit-stuck",
      link: "usb",
      source: { kind: "mock", index: 9, family: "ambit" },
      state: { kind: "failed", reason: "openFailed" },
    };
    mountBench({
      members: [first, second, board],
      units: [unitFor(first), unitFor(second), stuck],
    });
    const user = userEvent.setup();

    function connectButtons() {
      return [
        screen.getByRole("button", { name: "iot.groups.bench.connect" }),
        screen.getByRole("button", { name: "iot.groups.bench.connectBle" }),
        screen.getByRole("button", { name: "iot.groups.bench.reconnect" }),
        screen.getByRole("button", { name: "errors.tryAgain" }),
        screen.getByRole("button", { name: "common.remove" }),
      ];
    }

    render(<GroupBenchContent />);

    const ended = held();
    flasher.scripts.set(first.deviceId, ended.script);
    flasher.scripts.set(second.deviceId, succeeds);
    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:2" }));

    for (const button of connectButtons()) expect(button).toBeDisabled();
    expect(screen.getByText("iot.groups.bench.flash.connectPaused")).toHaveAttribute(
      "role",
      "status",
    );

    ended.finish();
    await waitFor(() => {
      for (const button of connectButtons()) expect(button).toBeEnabled();
    });
    expect(screen.queryByText("iot.groups.bench.flash.connectPaused")).not.toBeInTheDocument();

    const stopped = held();
    flasher.scripts.set(first.deviceId, stopped.script);
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.flash.start:2" }));
    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.stop" }));

    for (const button of connectButtons()) expect(button).toBeDisabled();

    stopped.finish();
    await waitFor(() => {
      for (const button of connectButtons()) expect(button).toBeEnabled();
    });
  });

  it("skips a device already on the picked release, by the version its unit reported", async () => {
    const current = ambit("Leaf 1", 1);
    const behind = ambit("Leaf 2", 2);
    mountBench({
      members: [current, behind],
      units: [unitFor(current, "1.3.0"), unitFor(behind, "1.2.0")],
      releases: {
        ambit: [
          createFirmwareRelease({ version: "v1.4.0-rc.1", prerelease: true }),
          createFirmwareRelease({ version: "v1.3.0" }),
        ],
      },
    });
    flasher.scripts.set(behind.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:2" }));

    const skipped = await resultsRow("Leaf 1");
    expect(within(skipped).getByText("iot.groups.bench.flash.row.skipped")).toBeVisible();
    expect(skipped).toHaveTextContent("errors.reason.ALREADY_ON_RELEASE:v1.3.0");
    await waitFor(() => {
      expect(events).toContain(`flash ${behind.deviceId} v1.3.0`);
    });
    expect(events).not.toContain("close unit-Leaf 1");
  });

  it("flashes a device on a developer build of the picked release, by the text its unit printed", async () => {
    const leaf = ambit("Leaf 1", 1);
    const unit = unitFor(leaf, "1.4.0");
    if (unit.state.kind === "connected") {
      unit.state.identity.firmwareBuild = "1.4.0-2-gabc123-dirty";
    }
    mountBench({ members: [leaf], units: [unit] });
    flasher.scripts.set(leaf.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:1" }));

    await waitFor(() => {
      expect(events).toContain(`flash ${leaf.deviceId} v1.4.0`);
    });
  });

  it("leaves an Ambyte on its newer release until the operator picks the older one, and says it goes back", async () => {
    const byte = createDeviceGroupMember({
      name: "Byte 1",
      deviceType: "ambyte",
      serialNumber: "94:A9:90:1C:2B:11",
    });
    const goesBack = "iot.groups.bench.flash.goesBack:1.5.0-rc.1:v1.4.0";
    mountBench({
      members: [byte],
      units: [unitFor(byte, "1.5.0-rc.1")],
      releases: { ambyte: [AMBYTE_V140] },
    });
    flasher.scripts.set(byte.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    const start = await screen.findByRole("button", { name: "iot.groups.bench.flash.start:1" });
    const release = await screen.findByRole("combobox", { name: /releaseLabel/ });
    expect(release).toHaveTextContent("iot.groups.bench.flash.releaseDefault:v1.4.0");
    expect(within(deviceRow("Byte 1")).queryByText(/goesBack/)).not.toBeInTheDocument();
    await user.click(start);

    expect(await resultsRow("Byte 1")).toHaveTextContent(
      "errors.reason.RELEASE_OLDER_THAN_UNIT:v1.4.0:1.5.0-rc.1",
    );
    expect(events).toEqual([]);

    await user.click(release);
    await user.click(screen.getByRole("option", { name: "v1.4.0" }));
    expect(within(deviceRow("Byte 1")).getByText(goesBack)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.flash.start:1" }));

    await waitFor(() => {
      expect(events).toContain(`flash ${byte.deviceId} v1.4.0`);
    });
  });

  it("skips the devices of a family the operator picked no release for", async () => {
    const leaf = ambit("Leaf 1", 1);
    mountBench({ members: [leaf], units: [unitFor(leaf)] });
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("combobox", { name: /releaseLabel/ }));
    await user.click(screen.getByRole("option", { name: "iot.groups.bench.flash.releaseNone" }));
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.flash.start:1" }));

    const skipped = await resultsRow("Leaf 1");
    expect(within(skipped).getByText("iot.groups.bench.flash.row.skipped")).toBeVisible();
    expect(skipped).toHaveTextContent("errors.reason.NO_RELEASE_PICKED:Ambit");
    expect(events).toEqual([]);
  });

  it("waits for a family's releases before Flash can start", async () => {
    const leaf = ambit("Leaf 1", 1);
    mountBench({ members: [leaf], units: [unitFor(leaf)] });
    server.mount(contract.iot.listIotFirmwareReleases, {
      body: { releases: [] },
      delay: "infinite",
    });

    render(<GroupBenchContent />);

    const devices = await screen.findByRole("list", {
      name: "iot.groups.bench.flash.devicesTitle",
    });
    await within(devices).findByText("iot.groups.bench.flash.reaches");
    expect(screen.getByRole("button", { name: "iot.groups.bench.flash.start:1" })).toBeDisabled();
  });

  it("offers Retry when a family's releases cannot be read, and skips its devices saying so", async () => {
    const leaf = ambit("Leaf 1", 1);
    mountBench({ members: [leaf], units: [unitFor(leaf)] });
    const reads = server.mount(
      contract.iot.listIotFirmwareReleases,
      releasesNotFound("GITHUB_RELEASES_FAILED"),
    );
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    expect(await screen.findByText("iot.groups.bench.flash.releasesLoadError:Ambit")).toBeVisible();
    const before = reads.callCount;
    await user.click(screen.getByRole("button", { name: "iot.onboarding.retry" }));
    await waitFor(() => {
      expect(reads.callCount).toBeGreaterThan(before);
    });

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:1" }));

    const skipped = await resultsRow("Leaf 1");
    expect(within(skipped).getByText("iot.groups.bench.flash.row.skipped")).toBeVisible();
    expect(skipped).toHaveTextContent("errors.reason.RELEASES_NOT_READ:Ambit");
    expect(events).toEqual([]);
  });

  it("leaves out a family the server has no releases for, asking once and saying why", async () => {
    const leaf = ambit("Leaf 1", 1);
    mountBench({ members: [leaf], units: [unitFor(leaf)] });
    const reads = server.mount(contract.iot.listIotFirmwareReleases, releasesNotFound("NOT_FOUND"));

    render(<GroupBenchContent />);

    expect(
      await screen.findByText(/iot\.groups\.bench\.flash\.ineligible\.noFirmware/),
    ).toBeVisible();
    expect(screen.getByText("iot.groups.bench.flash.releasesEmpty")).toBeVisible();
    expect(screen.queryByText(/releasesLoadError/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "iot.groups.bench.flash.start:0" })).toBeDisabled();
    expect(reads.callCount).toBe(1);
  });

  it("asks a person to choose the port only when the restart check cannot find it", async () => {
    const leaf = ambit("Leaf 1", 1);
    mountBench({ members: [leaf], units: [unitFor(leaf)] });
    const chosen = fakePort();
    requestPort.mockResolvedValue(chosen);
    flasher.scripts.set(
      leaf.deviceId,
      (report) =>
        new Promise((resolve) => {
          report.onStage("restarting");
          report.onNeedsPerson("choosePort");
          flasher.onOffer = () => {
            resolve({
              end: { kind: "succeeded", version: "1.4.0" },
              unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: chosen }),
            });
          };
        }),
    );
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:1" }));
    const waiting = await resultsRow("Leaf 1");
    expect(within(waiting).getByText("iot.groups.bench.flash.row.needsPerson")).toBeVisible();
    expect(within(waiting).getByText("iot.devices.firmware.flash.chooseAgain")).toBeVisible();
    expect(requestPort).not.toHaveBeenCalled();

    await user.click(
      within(waiting).getByRole("button", { name: "iot.devices.firmware.flash.choosePort" }),
    );

    expect(
      within(await resultsRow("Leaf 1")).getByText("iot.groups.bench.flash.row.succeeded"),
    ).toBeVisible();
    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(flasher.offered).toEqual([chosen]);
    expect(events.at(-1)).toBe("reopen unit-Leaf 1 on port");
  });

  it("says to plug a silent unit in again, with no port to choose, while its check goes on", async () => {
    const leaf = ambit("Leaf 1", 1);
    mountBench({ members: [leaf], units: [unitFor(leaf)] });
    flasher.scripts.set(
      leaf.deviceId,
      (report) =>
        new Promise(() => {
          report.onStage("restarting");
          report.onNeedsPerson("replug");
        }),
    );

    render(<GroupBenchContent />);

    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:1" }));
    const waiting = await resultsRow("Leaf 1");
    expect(within(waiting).getByText("iot.groups.bench.flash.row.needsPerson")).toBeVisible();
    expect(within(waiting).getByText("iot.devices.firmware.flash.stillSilent")).toBeVisible();
    expect(within(waiting).queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows each member's latest flash from the record after a reload, with no waiting rows", async () => {
    const flashed = ambit("Leaf 1", 1);
    const failed = ambit("Leaf 2", 2);
    const never = ambit("Leaf 3", 3);
    mountBench({
      members: [flashed, failed, never],
      units: [],
      latest: new Map([
        [flashed.deviceId, createFlashAction({ deviceId: flashed.deviceId })],
        [
          failed.deviceId,
          createFlashAction({
            deviceId: failed.deviceId,
            outcome: "failed",
            failure: { step: "write", code: "FLASH_WRITE_FAILED", values: {} },
          }),
        ],
      ]),
    });

    render(<GroupBenchContent />);

    const succeeded = await resultsRow("Leaf 1");
    expect(
      within(succeeded).getByText("iot.devices.firmware.flashes.outcome.succeeded"),
    ).toBeVisible();
    expect(succeeded).toHaveTextContent(/iot\.groups\.bench\.flash\.row\.lastFlash:1\.4\.0/);
    const stopped = await resultsRow("Leaf 2");
    expect(within(stopped).getByText("iot.devices.firmware.flashes.outcome.failed")).toBeVisible();
    expect(stopped).toHaveTextContent("errors.reason.FLASH_WRITE_FAILED");
    const results = within(
      screen.getByRole("list", { name: "iot.groups.bench.flash.resultsTitle" }),
    );
    expect(results.queryByText("Leaf 3")).not.toBeInTheDocument();
    expect(results.queryByText("iot.groups.bench.flash.row.waiting")).not.toBeInTheDocument();
  });

  it("says when the record could not be read, and reads it again when asked", async () => {
    const leaf = ambit("Leaf 1", 1);
    mountBench({ members: [leaf], units: [] });
    server.mount(contract.iot.listIotDeviceGroupLatestActions, { status: 500 });
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    expect(await screen.findByText("iot.groups.bench.flash.resultsLoadError")).toBeVisible();
    expect(screen.queryByText("iot.groups.bench.flash.resultsEmpty")).not.toBeInTheDocument();

    server.mount(contract.iot.listIotDeviceGroupLatestActions, {
      body: [createFlashAction({ deviceId: leaf.deviceId })],
    });
    await user.click(screen.getByRole("button", { name: "iot.onboarding.retry" }));

    expect(await resultsRow("Leaf 1")).toHaveTextContent(
      /iot\.groups\.bench\.flash\.row\.lastFlash:1\.4\.0/,
    );
  });

  it("reads the record and the member list once for the group, and once more when a run ends", async () => {
    const leaves = [ambit("Leaf 1", 1), ambit("Leaf 2", 2), ambit("Leaf 3", 3)];
    const { memberReads, latestReads } = mountBench({
      members: leaves,
      units: leaves.map((member) => unitFor(member)),
    });
    for (const member of leaves) flasher.scripts.set(member.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    const start = { name: "iot.groups.bench.flash.start:3" };
    await user.click(await screen.findByRole("button", start));

    await waitFor(() => {
      expect(latestReads.calls).toHaveLength(2);
    });
    expect(await screen.findByRole("button", start)).toBeEnabled();
    expect(memberReads.calls).toHaveLength(2);
    expect(latestReads.calls).toHaveLength(2);
    expect(latestReads.params.groupId).toBe(GROUP_ID);
  });

  it("lets the running device finish and record when the page is left, and starts no other", async () => {
    const [first, second] = [ambit("Leaf 1", 1), ambit("Leaf 2", 2)];
    const leaves = [first, second];
    mountBench({ members: leaves, units: leaves.map((member) => unitFor(member)) });
    const running = held();
    flasher.scripts.set(first.deviceId, running.script);
    flasher.scripts.set(second.deviceId, succeeds);
    const user = userEvent.setup();

    const { unmount } = render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.start:2" }));
    await screen.findAllByText("iot.groups.bench.flash.row.running");
    unmount();
    running.finish();

    await waitFor(() => {
      expect(events.at(-1)).toBe("reopen unit-Leaf 1 on port");
    });
    expect(events.filter((event) => event.startsWith("flash"))).toEqual([
      `flash ${first.deviceId} v1.4.0`,
    ]);
  });
});
