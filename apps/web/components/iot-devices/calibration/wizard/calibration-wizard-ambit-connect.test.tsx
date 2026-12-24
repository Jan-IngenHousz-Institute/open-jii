import {
  createCalibrationDefinition,
  createCalibrationDefinitionVersion,
  createCapabilities,
  createIotDevice,
  createIotDeviceDetail,
} from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, waitFor } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import {
  isComparableSerial,
  mayHoldUncomparableSerial,
  serialsMatch,
} from "@repo/api/domains/iot/iot.schema";
import type { IotDevice, IotDeviceDetail } from "@repo/api/domains/iot/iot.schema";
import type { ITransportAdapter } from "@repo/iot";

import { CalibrationWizard } from "./calibration-wizard";

const mockCreateAdapter = vi.fn<() => Promise<ITransportAdapter>>();

// Only the port is faked: connecting, the hello and the INFO question are the wizard's own.
vi.mock("@/hooks/iot/useIotCommunication/useIotCommunication", () => ({
  createAdapter: () => mockCreateAdapter(),
}));

const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";
const INFO = '{"command":"INFO"}';
const REPORTED = "34:85:18:AB:CD:EF";

/** The line firmware 1.3.0 and later prints for INFO. */
function infoReply(serial: string): string {
  return `{"status":"success","data":{"device_name":"AmbitV003","device_type":"ambit","device_id":"${serial}","firmware_version":"1.3.0"}}\n`;
}

/** Before 1.3.0 INFO fell into the envelope writer: an empty set and the frame token. */
const PRE_1_3_INFO_REPLY =
  '{"device_name":"AmbitV003","device_version":"1","device_battery":0,"device_firmware":"1.2.0","sample":[{"protocol_id":"NaN","set":[]}]}7A1E3AA1\n';

const BOOT_DUMP = [
  "rst:0x1 boot:0x13",
  "Calibration: ADPD: 0\t0\t0\t0\t0\t0",
  "Calibration: Name:AmbitV003 Actinic:1.0000 Spec:1.0000 Emit:0.9910",
  "FW: MAC:efcdab188534\tSize:1245184\tDate:Mar  5 2026",
  "FW: 1.3.0",
  "",
].join("\n");

function plugAmbit(infoLine: string) {
  const sent: string[] = [];
  let deliver: ((data: string) => void) | undefined;

  function reply(line: string): string {
    switch (line) {
      case "hello":
        return "NEW AmbitV003 Ready\n";
      case INFO:
        return infoLine;
      case "reboot":
        return BOOT_DUMP;
      default:
        return "BAD COMMAND\n";
    }
  }

  mockCreateAdapter.mockResolvedValue({
    isConnected: () => true,
    send: (payload) => {
      const line = payload.trim();
      sent.push(line);
      setTimeout(() => deliver?.(reply(line)), 0);
      return Promise.resolve();
    },
    onDataReceived: (callback) => {
      deliver = callback;
    },
    onStatusChanged: () => undefined,
    disconnect: () => Promise.resolve(),
  });
  return { sent };
}

const AMBIT = createIotDevice({
  deviceType: "ambit",
  serialNumber: "348518abcdef",
  name: "Greenhouse Ambit",
});

/** Registered under its label, which nothing an Ambit reports can match. */
const LABELLED = createIotDevice({
  deviceType: "ambit",
  serialNumber: "AMB-07",
  name: "Ambit 7",
});

interface PlatformAnswers {
  /** What the platform holds of every device beside its registration. */
  record?: Partial<IotDeviceDetail>;
  recordHeld?: Promise<void>;
  lookupHeld?: Promise<void>;
}

/** A platform holding the devices given, which registers others as they come. */
function mountPlatform(
  devices: IotDevice[],
  { record, recordHeld, lookupHeld }: PlatformAnswers = {},
) {
  const held = [...devices];
  const deviceRead = server.mount(contract.iot.getIotDevice, {
    unblock: recordHeld,
    body: ({ params }: SpyCall) =>
      createIotDeviceDetail({
        ...held.find((device) => device.id === params.deviceId),
        ...record,
      }),
  });
  const lookup = server.mount(contract.iot.lookupIotDevice, {
    unblock: lookupHeld,
    body: ({ query }: SpyCall) => {
      const match = held.find((device) =>
        serialsMatch(query.serialNumber, device.serialNumber, "ambit"),
      );
      if (match !== undefined || !mayHoldUncomparableSerial("ambit")) {
        return { device: match ?? null };
      }
      const uncomparable = held.filter(
        (device) => !isComparableSerial(device.serialNumber, "ambit"),
      );
      return { device: null, uncomparable };
    },
  });
  const register = server.mount(contract.iot.registerIotDevice, {
    status: 201,
    body: () => {
      const device = createIotDevice({
        deviceType: "ambit",
        serialNumber: REPORTED,
        name: "Ambit 01",
      });
      held.push(device);
      return device;
    },
  });
  return { deviceRead, lookup, register };
}

async function connect() {
  await userEvent.click(
    await screen.findByRole("button", { name: "iot.calibration.connect.action" }),
  );
  await screen.findByText("iot.calibration.connect.connected", {}, { timeout: 10_000 });
}

function renderSitting() {
  render(<CalibrationWizard family="ambit" presetDefinitionId={DEFINITION_ID} onClose={vi.fn()} />);
}

function renderForDevice(device: IotDevice) {
  render(
    <CalibrationWizard
      deviceId={device.id}
      family="ambit"
      serialNumber={device.serialNumber}
      deviceName={device.name}
      presetDefinitionId={DEFINITION_ID}
      onClose={vi.fn()}
    />,
  );
}

function next() {
  return screen.getByRole("button", { name: "iot.calibration.cta.next" });
}

describe("an Ambit at the wizard's Connect", { timeout: 30_000 }, () => {
  beforeEach(() => {
    Object.defineProperty(navigator, "serial", { value: {}, configurable: true });
    const definition = createCalibrationDefinition({ id: DEFINITION_ID, family: "ambit" });
    server.mount(contract.iot.getCalibrationDefinition, { body: definition });
    server.mount(contract.iot.getCalibrationVersionForFirmware, {
      body: createCalibrationDefinitionVersion({
        definitionId: DEFINITION_ID,
        captureProcedure: definition.captureProcedure,
      }),
    });
    server.mount(contract.iot.listMyBenchInstrumentDeclarations, { body: [] });
    server.mount(contract.iot.listCalibrationDefinitions, { body: [] });
    server.mount(contract.iot.getActiveDeviceCalibration, { body: null });
    server.mount(contract.iot.getRunDeviceCalibration, { body: null });
    server.mount(contract.iot.listIotDevices, { body: [AMBIT] });
    server.mount(contract.iot.listIotDeviceGroups, { body: [] });
    server.mount(contract.iot.listIotFirmwareReleases, { body: { releases: [] } });
    server.mount(contract.organizations.listMyOrganizations, { body: [] });
  });

  afterEach(() => {
    Reflect.deleteProperty(navigator, "serial");
  });

  it("matches a registered one to its device by the serial it answers INFO with", async () => {
    const { sent } = plugAmbit(infoReply(REPORTED));
    const { register } = mountPlatform([AMBIT]);
    renderSitting();
    await connect();

    await waitFor(() => expect(next()).toBeEnabled(), { timeout: 10_000 });
    expect(sent.filter((line) => line === INFO)).toHaveLength(1);
    expect(screen.queryByText("iot.calibration.sitting.whichDevice")).toBeNull();
    expect(register.called).toBe(false);
  });

  it("registers one nobody registered under the serial it reported, with no dialog", async () => {
    plugAmbit(infoReply(REPORTED));
    const { register } = mountPlatform([]);
    renderSitting();
    await connect();

    await waitFor(() => {
      expect(register.body).toMatchObject({
        deviceType: "ambit",
        serialNumber: REPORTED,
        name: "Ambit 01",
      });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await screen.findByText("iot.calibration.sitting.registeredAs")).toBeInTheDocument();
    await waitFor(() => expect(next()).toBeEnabled(), { timeout: 10_000 });
  });

  it("asks whether it is the one registered under its label, and registers no second device", async () => {
    plugAmbit(infoReply(REPORTED));
    const { register } = mountPlatform([LABELLED]);
    renderSitting();
    await connect();

    await userEvent.click(await screen.findByRole("radio", { name: /Ambit 7/ }));
    await waitFor(() => expect(next()).toBeEnabled(), { timeout: 10_000 });
    expect(register.called).toBe(false);
  });

  it("offers Register with its serial filled in beside an Ambit it may be", async () => {
    plugAmbit(infoReply(REPORTED));
    const { register } = mountPlatform([LABELLED]);
    renderSitting();
    await connect();

    expect(await screen.findByRole("radio", { name: /Ambit 7/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "iot.calibration.sitting.register" }));

    expect(screen.getByLabelText("iot.devices.dialog.serialLabel")).toHaveValue(REPORTED);
    expect(register.called).toBe(false);
  });

  it("refuses another Ambit on a device's own tab, and does not restart it to be read", async () => {
    const { sent } = plugAmbit(infoReply("34:85:18:00:00:01"));
    mountPlatform([AMBIT]);
    renderForDevice(AMBIT);
    await connect();

    expect(await screen.findByText("iot.calibration.connect.wrongUnit")).toBeInTheDocument();
    expect(next()).toBeDisabled();
    expect(sent).not.toContain("reboot");
  });

  describe("in a tray whose platform answers late", () => {
    /** Connects a unit whose lookup answers, then its device's record, each once asked for. */
    async function connectToLatePlatform(record?: Partial<IotDeviceDetail>) {
      const lookupHeld = Promise.withResolvers<void>();
      const recordHeld = Promise.withResolvers<void>();
      const { sent } = plugAmbit(infoReply(REPORTED));
      const { deviceRead, lookup } = mountPlatform([AMBIT], {
        record,
        lookupHeld: lookupHeld.promise,
        recordHeld: recordHeld.promise,
      });
      renderSitting();
      await connect();

      await waitFor(() => expect(lookup.called).toBe(true));
      lookupHeld.resolve();
      await waitFor(() => expect(deviceRead.called).toBe(true));
      const sentBeforeRecord = [...sent];
      recordHeld.resolve();
      return { sent, sentBeforeRecord };
    }

    it.each([
      {
        named: "a bench reference",
        record: { benchReferenceAt: "2026-12-01T00:00:00.000Z" },
        refusal: `errors.reason.BENCH_REFERENCE:${AMBIT.serialNumber}`,
      },
      {
        named: "a device the operator can only view",
        record: { capabilities: createCapabilities({ canManage: false }) },
        refusal: "iot.calibration.editAccessNeeded",
      },
    ])("never restarts $named", async ({ record, refusal }) => {
      const { sent } = await connectToLatePlatform(record);

      expect(
        await screen.findByText("iot.calibration.sitting.step.recorded.failed"),
      ).toBeInTheDocument();
      expect(screen.getAllByText(refusal)).toHaveLength(2);
      expect(next()).toBeDisabled();
      expect(sent).not.toContain("reboot");
    });

    it("restarts one that may be measured once its record says so", async () => {
      const { sent, sentBeforeRecord } = await connectToLatePlatform();

      await waitFor(() => expect(next()).toBeEnabled(), { timeout: 10_000 });
      expect(sentBeforeRecord).not.toContain("reboot");
      expect(sent.filter((line) => line === "reboot")).toHaveLength(1);
    });
  });

  it("runs a device registered under its label on its own tab, saying the unit is unchecked", async () => {
    plugAmbit(infoReply(REPORTED));
    mountPlatform([LABELLED]);
    renderForDevice(LABELLED);
    await connect();

    expect(await screen.findByText("iot.calibration.connect.uncomparableUnit")).toBeInTheDocument();
    expect(screen.queryByText("iot.calibration.connect.wrongUnit")).toBeNull();
    await waitFor(() => expect(next()).toBeEnabled(), { timeout: 10_000 });
  });

  it("confirms the device's own Ambit on its tab, in either byte order", async () => {
    plugAmbit(infoReply("EF:CD:AB:18:85:34"));
    mountPlatform([AMBIT]);
    renderForDevice(AMBIT);
    await connect();

    expect(await screen.findByText("iot.calibration.connect.unitConfirmed")).toBeInTheDocument();
    await waitFor(() => expect(next()).toBeEnabled(), { timeout: 10_000 });
  });

  it("leaves one whose firmware answers no INFO to be named by hand", async () => {
    plugAmbit(PRE_1_3_INFO_REPLY);
    const { lookup, register } = mountPlatform([AMBIT]);
    renderSitting();
    await connect();

    await userEvent.click(await screen.findByRole("radio", { name: /Greenhouse Ambit/ }));
    await waitFor(() => expect(next()).toBeEnabled(), { timeout: 10_000 });
    expect(lookup.called).toBe(false);
    expect(register.called).toBe(false);
  });
});
