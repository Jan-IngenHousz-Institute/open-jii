import type { BenchFlashStage } from "@/hooks/iot/useBenchFlash/bench-flash";
import type {
  MemberFlashReport,
  MemberFlashed,
  UnitReturn,
} from "@/hooks/iot/useGroupBenchFlash/group-bench-flash-run";
import type { BenchUnit } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import {
  createCapabilities,
  createCredentialsAction,
  createDeviceGroupDetail,
  createDeviceGroupMember,
  createFirmwareRelease,
  createIotDeviceDetail,
  createLocation,
  readOnlyCapabilities,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, waitFor, within } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { useParams } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ResourceCapabilities } from "@repo/api/domains/authorization/capabilities.schema";
import type { ExperimentLocation } from "@repo/api/domains/experiment/locations/experiment-locations.schema";
import type { DeviceAction } from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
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
  readSerial: (unitId: string) => {
    const state = bench.units.find((unit) => unit.id === unitId)?.state;
    return Promise.resolve(state?.kind === "connected" ? state.serial : undefined);
  },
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

const flasher = vi.hoisted(() => ({ scripts: new Map<string, Script>() }));

/** A fake flasher that notes what it was handed: a release, or the one kept, and the image's thing. */
vi.mock("@/hooks/iot/useGroupBenchFlash/bench-member-flasher", () => ({
  BenchMemberFlasher: class {
    /** Passes any release: what the check refuses is proven in its own tests. */
    check(_member: unknown, { version }: { version: string }) {
      return Promise.resolve({ outcome: "passed", release: { tag: version, version } });
    }
    flash(
      member: { deviceId: string },
      write: {
        release: { version: string } | { keeps: string };
        settings?: { held: { thingName: string } };
      },
      report: MemberFlashReport,
    ) {
      const { release, settings } = write;
      const version = "keeps" in release ? release.keeps : release.version;
      const image = settings === undefined ? "" : ` with ${settings.held.thingName}`;
      events.push(`flash ${member.deviceId} ${version}${image}`);

      const script = flasher.scripts.get(member.deviceId);
      if (script === undefined) throw new Error(`no script for ${member.deviceId}`);
      return script(report);
    }
    offer() {
      return undefined;
    }
  },
}));

const GROUP_ID = "11111111-1111-4111-8111-111111111111";
const EXPERIMENT = { id: "55555555-5555-4555-8555-555555555555", name: "Canopy run" };
const OTHER_EXPERIMENT = { id: "66666666-6666-4666-8666-666666666666", name: "Root trial" };
const WIFI_PASSWORD = "sunflower-field-42";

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
    source: { kind: "serial", port: fakePort() },
    state: {
      kind: "connected",
      family,
      identity: { family, deviceId: member.serialNumber, firmwareVersion, raw: {} },
      serial: member.serialNumber,
      driver: new GenericDeviceDriver(),
    },
  };
}

function ambyte(name: string, index: number, overrides: Partial<IotDeviceGroupMember> = {}) {
  return createDeviceGroupMember({
    name,
    deviceType: "ambyte",
    serialNumber: `94:A9:90:1C:2B:1${index}`,
    status: "registered",
    ...overrides,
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

const namesAnotherThing: Script = (report) => {
  report.onStage("restarting");
  return Promise.resolve({
    end: {
      kind: "failed",
      reason: {
        code: "THING_NAME_MISMATCH",
        values: { expected: "ambyte_expected", reported: "ambyte_other" },
      },
      step: "check_identity",
    },
    unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: fakePort() }),
  });
};

/** A flash that runs until the test lets it finish, at the given stage when there is one. */
function held(at?: BenchFlashStage) {
  let finish: () => void = () => undefined;
  const script: Script = (report) =>
    new Promise((resolve) => {
      if (at !== undefined) report.onStage(at);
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
  latest?: ReadonlyMap<string, DeviceAction>;
  /** The experiments each device is bound to, by device. */
  bindings?: ReadonlyMap<string, (typeof EXPERIMENT)[]>;
  /** The sites of whichever experiment is picked. */
  locations?: ExperimentLocation[];
}

/** The members whose latest credentials write the record holds as not on the unit. */
const notOnUnit = new Set<string>();

function mountBench({
  members,
  units,
  access = new Map(),
  latest = new Map(),
  bindings = new Map(),
  locations = [],
}: Bench) {
  bench.units = units;
  server.mount(contract.iot.getIotDeviceGroup, { body: createDeviceGroupDetail({ id: GROUP_ID }) });
  const memberReads = server.mount(contract.iot.listIotDeviceGroupMembers, {
    body: () =>
      members.map((member) => ({
        ...member,
        credentialsNotOnUnit: notOnUnit.has(member.deviceId),
      })),
  });
  server.mount(contract.iot.getIotDevice, {
    body: (call: SpyCall) => {
      const id = String(call.params.deviceId);
      return createIotDeviceDetail({ id, capabilities: access.get(id) ?? createCapabilities() });
    },
  });
  server.mount(contract.iot.listIotFirmwareReleases, { body: { releases: [AMBYTE_V140] } });
  const latestReads = server.mount(contract.iot.listIotDeviceGroupLatestActions, {
    body: [...latest.values()],
  });
  server.mount(contract.experiments.listExperiments, { body: [EXPERIMENT, OTHER_EXPERIMENT] });
  server.mount(contract.experiments.getExperimentLocations, { body: locations });
  server.mount(contract.iot.listDeviceExperiments, {
    body: (call: SpyCall) =>
      (bindings.get(String(call.params.deviceId)) ?? []).map((experiment) => ({
        ...experiment,
        status: "active",
        addedAt: "2026-12-01T10:00:00.000Z",
      })),
  });
  const issue = server.mount(contract.iot.issueIotSettingsImage, {
    body: (call: SpyCall) => ({
      thingName: `ambyte_${String(call.params.deviceId).slice(0, 8)}`,
      endpoint: "example-ats.iot.eu-central-1.amazonaws.com",
      offset: 0x9000,
      image: btoa("NVS"),
      credentialsWriteId: crypto.randomUUID(),
    }),
  });
  const finishWrite = server.mount(contract.iot.finishDeviceCredentialsWrite, { body: {} });

  return { issue, finishWrite, memberReads, latestReads };
}

function issuedFor(issue: { calls: SpyCall[] }) {
  return issue.calls.map((call) => String(call.params.deviceId));
}

function thingOf(member: IotDeviceGroupMember) {
  return `ambyte_${member.deviceId.slice(0, 8)}`;
}

function listed(name: string, label: string) {
  const row = within(screen.getByRole("list", { name }))
    .getAllByRole("listitem")
    .find((item) => within(item).queryByText(label) !== null);
  if (row === undefined) throw new Error(`${label} is not in ${name}`);
  return row;
}

const deviceRow = (label: string) => listed("iot.groups.bench.flash.devicesTitle", label);
const memberRow = (label: string) => listed("iot.groups.bench.membersTitle", label);

async function resultsRow(label: string) {
  await screen.findByRole("list", { name: "iot.groups.bench.flash.resultsTitle" });
  return listed("iot.groups.bench.flash.resultsTitle", label);
}

async function chooseCredentials() {
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("radio", { name: "iot.groups.bench.credentials.action" }),
  );
  await screen.findByText("iot.groups.bench.credentials.settingsTitle");
}

async function fillExperimentAndNetwork() {
  const user = userEvent.setup();

  await user.click(
    await screen.findByRole("combobox", { name: "iot.devices.firmware.flash.ambyte.experiment" }),
  );
  await user.click(await screen.findByRole("option", { name: EXPERIMENT.name }));
  await user.type(screen.getByLabelText("iot.devices.firmware.flash.ambyte.ssid"), "JII-Field");
  await user.type(
    screen.getByLabelText("iot.devices.firmware.flash.ambyte.password"),
    WIFI_PASSWORD,
  );
}

/** The settings of an experiment without a site, whose browser zone a person confirms. */
async function fillSettings() {
  const user = userEvent.setup();

  await fillExperimentAndNetwork();
  await screen.findByText("iot.devices.firmware.flash.ambyte.timezoneFrom.noSite");
  await user.click(
    screen.getByRole("checkbox", { name: "iot.devices.firmware.flash.ambyte.timezoneConfirm" }),
  );
}

const requestPort = vi.fn<() => Promise<SerialPort>>();

describe("GroupBenchCredentials", () => {
  beforeEach(() => {
    vi.mocked(useParams).mockReturnValue({ groupId: GROUP_ID });
    events.length = 0;
    flasher.scripts.clear();
    notOnUnit.clear();
    requestPort.mockReset();
    vi.stubGlobal("navigator", { ...navigator, serial: { requestPort, getPorts: vi.fn() } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("says why Credentials leaves out an Ambit, a MultispeQ and an Ambyte the operator may not write", async () => {
    const byte = ambyte("Byte 1", 1);
    const viewOnly = ambyte("Byte 2", 2);
    const leaf = createDeviceGroupMember({
      name: "Leaf 1",
      deviceType: "ambit",
      serialNumber: "94:A9:90:1C:2B:01",
    });
    const multispeq = createDeviceGroupMember({
      name: "MultispeQ 1",
      deviceType: "multispeq",
      serialNumber: "AA:BB:CC:DD:EE:FF",
    });
    const members = [byte, viewOnly, leaf, multispeq];
    mountBench({
      members,
      units: members.map((member) => unitFor(member, "1.3.0")),
      access: new Map([[viewOnly.deviceId, readOnlyCapabilities]]),
    });

    render(<GroupBenchContent />);
    await chooseCredentials();

    await waitFor(() => {
      expect(
        within(deviceRow("Byte 2")).getByText("iot.groups.bench.credentials.mayNotWrite:Byte 2"),
      ).toBeVisible();
    });
    expect(
      within(deviceRow("Byte 1")).getByText("iot.groups.bench.credentials.reaches"),
    ).toBeVisible();
    expect(
      within(deviceRow("Leaf 1")).getByText("iot.groups.bench.flash.ineligible.onlyAmbyte:Ambit"),
    ).toBeVisible();
    expect(
      within(deviceRow("MultispeQ 1")).getByText(
        "iot.groups.bench.flash.ineligible.onlyAmbyte:MultispeQ",
      ),
    ).toBeVisible();
    for (const left of ["Byte 2", "Leaf 1", "MultispeQ 1"]) {
      expect(
        within(deviceRow(left)).getByText("iot.groups.bench.credentials.notWritten"),
      ).toBeVisible();
    }
    expect(
      screen.getByRole("button", { name: "iot.groups.bench.credentials.start:1" }),
    ).toBeEnabled();
  });

  it("speaks of Credentials while nothing has run and it reaches no member", async () => {
    const leaf = createDeviceGroupMember({
      name: "Leaf 1",
      deviceType: "ambit",
      serialNumber: "94:A9:90:1C:2B:01",
    });
    mountBench({ members: [leaf], units: [unitFor(leaf, "1.3.0")] });

    render(<GroupBenchContent />);
    expect(await screen.findByText("iot.groups.bench.flash.resultsEmpty")).toBeVisible();
    await chooseCredentials();

    expect(screen.getByText("iot.groups.bench.credentials.resultsEmpty")).toBeVisible();
    expect(screen.getByText("iot.groups.bench.credentials.releasesEmpty")).toBeVisible();
  });

  it("says a member is bound to other experiments than the one picked", async () => {
    const byte = ambyte("Byte 1", 1, { boundExperimentCount: 2 });
    mountBench({
      members: [byte],
      units: [unitFor(byte, "1.3.0")],
      bindings: new Map([[byte.deviceId, [EXPERIMENT, OTHER_EXPERIMENT]]]),
    });

    render(<GroupBenchContent />);
    await chooseCredentials();

    expect(
      await within(deviceRow("Byte 1")).findByText("iot.groups.bench.credentials.boundElsewhere:2"),
    ).toBeVisible();

    await fillSettings();

    expect(
      await within(deviceRow("Byte 1")).findByText("iot.groups.bench.credentials.boundElsewhere:1"),
    ).toBeVisible();
  });

  it("keeps each unit's running release when asked, and skips a unit that names no firmware", async () => {
    const named = ambyte("Byte 1", 1);
    const blank = ambyte("Byte 2", 2);
    const { issue } = mountBench({
      members: [named, blank],
      units: [unitFor(named, "1.3.0"), unitFor(blank)],
    });
    flasher.scripts.set(named.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    await chooseCredentials();
    await user.click(await screen.findByRole("combobox", { name: /releaseLabel/ }));
    await user.click(
      screen.getByRole("option", { name: "iot.groups.bench.credentials.keepRunning" }),
    );

    expect(
      within(deviceRow("Byte 2")).getByText(
        "iot.devices.firmware.flash.ambyte.writeSettingsNeedsVersion",
      ),
    ).toBeVisible();

    await fillSettings();
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.credentials.start:2" }));

    const skipped = await resultsRow("Byte 2");
    expect(skipped).toHaveTextContent("errors.reason.UNIT_NAMES_NO_FIRMWARE");
    await waitFor(() => {
      expect(events).toContain(`flash ${named.deviceId} 1.3.0 with ${thingOf(named)}`);
    });
    expect(issuedFor(issue)).toEqual([named.deviceId]);
    expect(issue.body).toMatchObject({ firmwareVersion: "1.3.0" });
  });

  it("warns how many Ambytes hold a certificate, issues nothing until confirmed, and goes on past a failure", async () => {
    const holds = ambyte("Byte 1", 1, { status: "active" });
    const fresh = ambyte("Byte 2", 2);
    const leaf = createDeviceGroupMember({
      name: "Leaf 1",
      deviceType: "ambit",
      serialNumber: "94:A9:90:1C:2B:01",
    });
    const members = [holds, fresh, leaf];
    const { issue, finishWrite } = mountBench({
      members,
      units: members.map((member) => unitFor(member, "1.3.0")),
    });
    flasher.scripts.set(holds.deviceId, namesAnotherThing);
    flasher.scripts.set(fresh.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    await chooseCredentials();
    await fillSettings();
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.credentials.start:2" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("iot.groups.bench.credentials.rotateConfirm:1")).toBeVisible();
    expect(issue.called).toBe(false);
    expect(events).toEqual([]);

    notOnUnit.add(holds.deviceId);
    await user.click(
      within(confirm).getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.rotateAction",
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "iot.groups.bench.credentials.start:2" }),
      ).toBeEnabled();
    });
    expect(events).toEqual([
      "close unit-Byte 1",
      `flash ${holds.deviceId} v1.4.0 with ${thingOf(holds)}`,
      "reopen unit-Byte 1 on port",
      "close unit-Byte 2",
      `flash ${fresh.deviceId} v1.4.0 with ${thingOf(fresh)}`,
      "reopen unit-Byte 2 on port",
    ]);
    expect(issuedFor(issue)).toEqual([holds.deviceId, fresh.deviceId]);
    expect(issue.body).toEqual({
      experimentId: EXPERIMENT.id,
      network: { ssid: "JII-Field", password: WIFI_PASSWORD },
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      firmwareVersion: "1.4.0",
    });
    expect(finishWrite.calls).toHaveLength(0);

    const failed = await resultsRow("Byte 1");
    expect(within(failed).getByText("iot.groups.bench.flash.row.failed")).toBeVisible();
    expect(failed).toHaveTextContent("iot.devices.firmware.flashes.step.check_identity");
    expect(failed).toHaveTextContent(
      "errors.reason.THING_NAME_MISMATCH:ambyte_expected:ambyte_other",
    );
    expect(failed).toHaveTextContent("iot.groups.bench.credentials.notOnUnitNext");
    expect(
      within(await resultsRow("Byte 2")).getByText("iot.groups.bench.flash.row.succeeded"),
    ).toBeVisible();
    await waitFor(() => {
      expect(
        within(memberRow("Byte 1")).getByText("iot.devices.credentials.notOnUnit"),
      ).toBeVisible();
    });
    expect(
      within(memberRow("Byte 2")).queryByText("iot.devices.credentials.notOnUnit"),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("iot.devices.firmware.flash.ambyte.password")).toHaveValue("");
    expect(requestPort).not.toHaveBeenCalled();

    flasher.scripts.set(holds.deviceId, succeeds);
    await fillSettings();
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.credentials.start:2" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.rotateAction",
      }),
    );

    await waitFor(() => {
      expect(issuedFor(issue)).toEqual([
        holds.deviceId,
        fresh.deviceId,
        holds.deviceId,
        fresh.deviceId,
      ]);
    });
  });

  it("shows what the Ambyte reported, with a refused clock's text as the unit printed it", async () => {
    const byte = ambyte("Byte 1", 1);
    mountBench({ members: [byte], units: [unitFor(byte, "1.3.0")] });
    const unitMessage = "E (5123) rtc: set failed: ESP_ERR_TIMEOUT";
    flasher.scripts.set(byte.deviceId, () =>
      Promise.resolve({
        end: {
          kind: "succeeded",
          version: "1.4.0",
          unit: {
            firmware: "1.4.0",
            schedule: {
              source: "NONE",
              sha256: null,
              workbookVersionId: null,
              scriptVersion: null,
            },
            clock: { outcome: "refused", unitMessage },
            wifi: { outcome: "notJoined", network: "JII-Field", seconds: 60 },
          },
        },
        unitReturn: Promise.resolve<UnitReturn>({ kind: "port", port: fakePort() }),
      }),
    );
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    await chooseCredentials();
    await fillSettings();
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.credentials.start:1" }));

    const row = await resultsRow("Byte 1");
    await waitFor(() => {
      expect(within(row).getByText("iot.groups.bench.flash.row.succeeded")).toBeVisible();
    });
    expect(
      within(row).getByText("iot.devices.firmware.flash.ambyte.report.clockRefused"),
    ).toBeVisible();
    const printed = within(row).getByText(unitMessage);
    expect(printed.closest("figure")).toHaveTextContent(
      "iot.devices.firmware.flashes.deviceMessage",
    );
    expect(within(row).getByRole("alert")).toHaveTextContent(
      "iot.devices.firmware.flash.ambyte.report.wifiNotJoinedNext:JII-Field",
    );
  });

  it("issues with the zone of the experiment's site, which nobody has to confirm", async () => {
    const byte = ambyte("Byte 1", 1);
    const { issue } = mountBench({
      members: [byte],
      units: [unitFor(byte, "1.3.0")],
      locations: [createLocation({ name: "Chamwe", latitude: -15.4, longitude: 28.3 })],
    });
    flasher.scripts.set(byte.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    await chooseCredentials();
    await fillExperimentAndNetwork();
    await screen.findByText("iot.devices.firmware.flash.ambyte.timezoneFrom.site:Chamwe");
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.credentials.start:1" }));

    await waitFor(() => {
      expect(issue.body).toMatchObject({ timezone: "Africa/Lusaka" });
    });
  });

  it("lets an Ambyte waiting for its Wi-Fi finish on Stop, and starts no other", async () => {
    const first = ambyte("Byte 1", 1);
    const second = ambyte("Byte 2", 2);
    const { issue } = mountBench({
      members: [first, second],
      units: [unitFor(first, "1.3.0"), unitFor(second, "1.3.0")],
    });
    const joining = held("joining");
    flasher.scripts.set(first.deviceId, joining.script);
    flasher.scripts.set(second.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    await chooseCredentials();
    await fillSettings();
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.credentials.start:2" }));
    await waitFor(async () => {
      expect(await resultsRow("Byte 1")).toHaveTextContent(
        "iot.devices.firmware.flash.stage.joining",
      );
    });
    expect(screen.getByText("iot.groups.bench.credentials.connectPaused")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.flash.stop" }));
    joining.finish();

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "iot.groups.bench.credentials.start:2" }),
      ).toBeEnabled();
    });
    expect(issue.calls).toHaveLength(1);
    expect(
      within(await resultsRow("Byte 1")).getByText("iot.groups.bench.flash.row.succeeded"),
    ).toBeVisible();
    expect(
      within(await resultsRow("Byte 2")).getByText("iot.groups.bench.flash.row.waiting"),
    ).toBeVisible();
  });

  it("reads the member list and the record again once when a run ends, however many it wrote to", async () => {
    const bytes = [ambyte("Byte 1", 1), ambyte("Byte 2", 2), ambyte("Byte 3", 3)];
    const { memberReads, latestReads } = mountBench({
      members: bytes,
      units: bytes.map((member) => unitFor(member, "1.3.0")),
    });
    for (const member of bytes) flasher.scripts.set(member.deviceId, succeeds);
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    await chooseCredentials();
    await fillSettings();
    const before = { members: memberReads.calls.length, latest: latestReads.calls.length };
    const start = { name: "iot.groups.bench.credentials.start:3" };
    await user.click(screen.getByRole("button", start));

    await waitFor(() => {
      expect(latestReads.calls).toHaveLength(before.latest + 1);
    });
    expect(await screen.findByRole("button", start)).toBeEnabled();
    expect(events.filter((event) => event.startsWith("flash "))).toHaveLength(3);
    expect(memberReads.calls).toHaveLength(before.members + 1);
    expect(latestReads.calls).toHaveLength(before.latest + 1);
  });

  it("counts only the Ambytes the run writes to in the rotate warning", async () => {
    const named = ambyte("Byte 1", 1, { status: "active" });
    const blank = ambyte("Byte 2", 2, { status: "active" });
    const { issue } = mountBench({
      members: [named, blank],
      units: [unitFor(named, "1.3.0"), unitFor(blank)],
    });
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    await chooseCredentials();
    await user.click(await screen.findByRole("combobox", { name: /releaseLabel/ }));
    await user.click(
      screen.getByRole("option", { name: "iot.groups.bench.credentials.keepRunning" }),
    );
    await fillSettings();
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.credentials.start:2" }));

    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("iot.groups.bench.credentials.rotateConfirm:1")).toBeVisible();
    expect(issue.called).toBe(false);
  });

  it("issues nothing to an Ambyte on a newer release until the operator picks the older one, and says it goes back", async () => {
    const byte = ambyte("Byte 1", 1, { status: "active" });
    const { issue } = mountBench({ members: [byte], units: [unitFor(byte, "1.5.0")] });
    flasher.scripts.set(byte.deviceId, succeeds);
    const user = userEvent.setup();
    const start = { name: "iot.groups.bench.credentials.start:1" };

    render(<GroupBenchContent />);
    await chooseCredentials();
    await fillSettings();
    expect(within(deviceRow("Byte 1")).queryByText(/goesBack/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", start));

    expect(await resultsRow("Byte 1")).toHaveTextContent(
      "errors.reason.RELEASE_OLDER_THAN_UNIT:v1.4.0:1.5.0",
    );
    expect(issue.called).toBe(false);

    await fillSettings();
    await user.click(screen.getByRole("combobox", { name: /releaseLabel/ }));
    await user.click(screen.getByRole("option", { name: "v1.4.0" }));
    expect(
      within(deviceRow("Byte 1")).getByText("iot.groups.bench.flash.goesBack:1.5.0:v1.4.0"),
    ).toBeVisible();
    await user.click(screen.getByRole("button", start));

    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("iot.groups.bench.credentials.rotateConfirm:1")).toBeVisible();
    await user.click(
      within(confirm).getByRole("button", {
        name: "iot.devices.firmware.flash.ambyte.rotateAction",
      }),
    );
    await waitFor(() => {
      expect(events).toContain(`flash ${byte.deviceId} v1.4.0 with ${thingOf(byte)}`);
    });
    expect(issuedFor(issue)).toEqual([byte.deviceId]);
  });

  it("says nothing changed on the unit when the platform refuses before issuing anything", async () => {
    const byte = ambyte("Byte 1", 1);
    mountBench({ members: [byte], units: [unitFor(byte, "1.3.0")] });
    const issue = server.mount(contract.iot.issueIotSettingsImage, {
      status: 400,
      body: {
        defined: false,
        code: "BAD_REQUEST",
        status: 400,
        message: "Cannot onboard a device to an archived experiment",
        data: { code: "EXPERIMENT_ARCHIVED", details: { experimentName: "Old trial" } },
      },
    });
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    await chooseCredentials();
    await fillSettings();
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.credentials.start:1" }));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "iot.groups.bench.credentials.start:1" }),
      ).toBeEnabled();
    });
    expect(issue.calls).toHaveLength(1);
    expect(events).toEqual([]);
    const refused = await resultsRow("Byte 1");
    expect(within(refused).getByText("iot.groups.bench.flash.row.failed")).toBeVisible();
    expect(refused).toHaveTextContent("iot.devices.firmware.flashes.step.issue");
    expect(refused).toHaveTextContent("errors.reason.EXPERIMENT_ARCHIVED:Old trial");
    expect(refused).not.toHaveTextContent("iot.groups.bench.credentials.notOnUnitNext");
    expect(
      within(memberRow("Byte 1")).queryByText("iot.devices.credentials.notOnUnit"),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["replaced", ["cert-1", "cert-2"], "certificate.replaced"],
    ["perhaps replaced", ["cert-1", null], "certificate.unknown"],
  ] as const)(
    "says on the row that a certificate was %s when no settings image came back",
    async (_case, [before, after], text) => {
      const byte = ambyte("Byte 1", 1);
      mountBench({ members: [byte], units: [unitFor(byte, "1.3.0")] });
      const issue = server.mount(contract.iot.issueIotSettingsImage, { status: 500 });
      server.mount(contract.iot.getIotDevice, {
        body: (call: SpyCall) => {
          const id = String(call.params.deviceId);
          return createIotDeviceDetail({
            id,
            capabilities: createCapabilities(),
            certificateId: issue.called ? (after ?? before) : before,
          });
        },
      });
      const user = userEvent.setup();

      render(<GroupBenchContent />);
      await chooseCredentials();
      await fillSettings();
      await user.click(
        screen.getByRole("button", { name: "iot.groups.bench.credentials.start:1" }),
      );

      const refused = await resultsRow("Byte 1");
      await waitFor(() => {
        expect(refused).toHaveTextContent("errors.reason.SETTINGS_IMAGE_NOT_RECEIVED");
      });
      expect(refused).toHaveTextContent(`iot.devices.firmware.flash.ambyte.${text}`);
      expect(refused).not.toHaveTextContent("iot.groups.bench.credentials.notOnUnitNext");
      expect(events).toEqual([]);
    },
  );

  it("lets the running Ambyte finish on Stop after this device, and issues nothing for the rest", async () => {
    const first = ambyte("Byte 1", 1);
    const bytes = [first, ambyte("Byte 2", 2), ambyte("Byte 3", 3)];
    const { issue } = mountBench({
      members: bytes,
      units: bytes.map((member) => unitFor(member, "1.3.0")),
    });
    const running = held();
    for (const member of bytes) flasher.scripts.set(member.deviceId, succeeds);
    flasher.scripts.set(first.deviceId, running.script);
    const user = userEvent.setup();

    render(<GroupBenchContent />);
    await chooseCredentials();
    await fillSettings();
    await user.click(screen.getByRole("button", { name: "iot.groups.bench.credentials.start:3" }));
    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.flash.stop" }));
    running.finish();

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "iot.groups.bench.credentials.start:3" }),
      ).toBeEnabled();
    });
    expect(issue.calls).toHaveLength(1);
    expect(
      within(await resultsRow("Byte 1")).getByText("iot.groups.bench.flash.row.succeeded"),
    ).toBeVisible();
    for (const waiting of ["Byte 2", "Byte 3"]) {
      expect(
        within(await resultsRow(waiting)).getByText("iot.groups.bench.flash.row.waiting"),
      ).toBeVisible();
    }
  });

  it("shows each member's latest credentials write from the record after a reload, and marks the one not on its unit", async () => {
    const written = ambyte("Byte 1", 1);
    const failed = ambyte("Byte 2", 2);
    notOnUnit.add(failed.deviceId);
    mountBench({
      members: [written, failed],
      units: [],
      latest: new Map([
        [written.deviceId, createCredentialsAction({ deviceId: written.deviceId })],
        [
          failed.deviceId,
          createCredentialsAction({
            deviceId: failed.deviceId,
            outcome: "failed",
            failure: { step: "write", code: "FLASH_WRITE_FAILED", values: {} },
          }),
        ],
      ]),
    });

    render(<GroupBenchContent />);
    await chooseCredentials();

    const succeeded = await resultsRow("Byte 1");
    expect(
      within(succeeded).getByText("iot.devices.firmware.flashes.outcome.succeeded"),
    ).toBeVisible();
    expect(succeeded).toHaveTextContent(/iot\.groups\.bench\.credentials\.lastWrite:/);
    const stopped = await resultsRow("Byte 2");
    expect(within(stopped).getByText("iot.devices.firmware.flashes.outcome.failed")).toBeVisible();
    expect(stopped).toHaveTextContent("errors.reason.FLASH_WRITE_FAILED");
    expect(
      within(screen.getByRole("list", { name: "iot.groups.bench.flash.resultsTitle" })).queryByText(
        "iot.groups.bench.flash.row.waiting",
      ),
    ).not.toBeInTheDocument();
    expect(
      within(memberRow("Byte 2")).getByText("iot.devices.credentials.notOnUnit"),
    ).toBeVisible();
    expect(
      within(memberRow("Byte 1")).queryByText("iot.devices.credentials.notOnUnit"),
    ).not.toBeInTheDocument();
  });
});
