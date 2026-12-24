import { BenchFlashSession } from "@/hooks/iot/useBenchFlash/bench-flash-session";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import { MockTransportAdapter } from "~/lib/iot/mock-devices";

import type {
  DeviceIdentity,
  IdentifiedDevice,
  IdentifyDeviceOptions,
  ITransportAdapter,
  SensorFamily,
} from "@repo/iot";
import {
  AmbyteDriver,
  AmbyteRefusal,
  AmbyteTransportError,
  GenericCommandConnector,
} from "@repo/iot";
import { ChooserClosedError, SerialPortInUseError } from "@repo/iot/transport/web";

import { useIotGroupConnections } from "./useIotGroupConnections";

const mockRequestPort = vi.fn<() => Promise<unknown>>();
const mockKnownPorts = vi.fn<() => Promise<unknown[]>>();
const mockSerialConnect = vi.fn<(port: unknown) => Promise<unknown>>();
const mockIdentifyDevice =
  vi.fn<(adapter: unknown, options?: IdentifyDeviceOptions) => Promise<unknown>>();
const mockReadSerialOverInfo = vi.fn<(driver: unknown, family: string) => Promise<unknown>>();

vi.mock("@repo/iot/transport/web", () => ({
  WebSerialAdapter: {
    requestPort: () => mockRequestPort(),
    knownPorts: () => mockKnownPorts(),
    connect: (port: unknown) => mockSerialConnect(port),
  },
  WebBluetoothAdapter: { requestDevice: vi.fn(), connect: vi.fn() },
  ChooserClosedError: class ChooserClosedError extends Error {},
  SerialPortInUseError: class SerialPortInUseError extends Error {},
}));

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  identifyDevice: (adapter: unknown, options?: IdentifyDeviceOptions) =>
    mockIdentifyDevice(adapter, options),
  readSerialOverInfo: (driver: unknown, family: string) => mockReadSerialOverInfo(driver, family),
}));

function makePort(info: Record<string, unknown> = { usbVendorId: 0x303a, usbProductId: 0x1001 }) {
  return { getInfo: () => info };
}

function makeAdapter() {
  let statusCallback: ((connected: boolean) => void) | undefined;
  return {
    onStatusChanged: vi.fn((callback: (connected: boolean) => void) => {
      statusCallback = callback;
    }),
    disconnect: vi.fn().mockResolvedValue(undefined),
    isConnected: vi.fn(() => true),
    emitStatus: (connected: boolean) => statusCallback?.(connected),
  };
}

function makeConnector(adapter: ReturnType<typeof makeAdapter>) {
  return {
    destroy: vi.fn(async () => {
      // A driver's destroy disconnects its transport, which reports false like an unplug.
      adapter.emitStatus(false);
      await Promise.resolve();
    }),
  };
}

/** One port on the bench: its adapter once opened, and the identity its unit reports. */
function plug(family: SensorFamily, serial?: string, info?: Record<string, unknown>) {
  const port = makePort(info);
  const adapter = makeAdapter();
  const connector = makeConnector(adapter);
  const identity = { family, deviceId: serial, raw: {} };
  return { port, adapter, connector, identified: { family, info: identity, connector } };
}

type Plugged = ReturnType<typeof plug>;

// A group of MiniPARs, Ambits or generic devices, which none pairs over Bluetooth Classic.
const USB_ONLY = { opensBluetooth: false };

const NO_AMBYTE = { waitsForAmbyte: false };
const WITH_AMBYTE = { waitsForAmbyte: true };
const AMBYTE_MAC = "02:AB:CD:EF:01:23";

/** A port that answers no probe, so identifying it ends on the raw connector. */
function plugSilent(info?: Record<string, unknown>) {
  const port = makePort(info);
  const adapter = makeAdapter();
  const connector = new GenericCommandConnector();
  vi.spyOn(connector, "initialize").mockImplementation(() => undefined);
  vi.spyOn(connector, "destroy").mockResolvedValue(undefined);
  const identity: DeviceIdentity = { family: "generic", raw: {} };
  const identified = { family: "generic", info: identity, connector };
  return { port, adapter, connector, identified };
}

/** The Ambyte driver over a console that shows its prompt and answers `identity` with `mac`. */
function ambyteConsole(mac: string | undefined = AMBYTE_MAC) {
  const driver = new AmbyteDriver();
  vi.spyOn(driver, "waitForConsole").mockResolvedValue(undefined);
  vi.spyOn(driver, "getDeviceIdentity").mockResolvedValue({
    family: "ambyte",
    deviceId: mac,
    raw: {},
  });
  vi.spyOn(driver, "destroy").mockResolvedValue(undefined);
  return driver;
}

/** What `assumeFamily: "ambyte"` hands back: the driver, with no identity read yet. */
function assumedAmbyte(driver: AmbyteDriver) {
  return { family: "ambyte", info: { family: "ambyte", raw: {} }, connector: driver };
}

/** Connects one silent port; asked again as an Ambyte, it answers with `asAmbyte`. */
function wireSilent(silent: ReturnType<typeof plugSilent>, asAmbyte: () => Promise<unknown>) {
  mockRequestPort.mockResolvedValueOnce(silent.port);
  mockSerialConnect.mockResolvedValue(silent.adapter);
  mockIdentifyDevice.mockImplementation((_adapter, options) =>
    options?.assumeFamily === "ambyte" ? asAmbyte() : Promise.resolve(silent.identified),
  );
}

/**
 * An Ambyte caught mid-boot: a log line saying "ready" answers the hello, the INFO probe meets
 * silence, and then its console shows its prompt and answers `identity`.
 */
function bootingAmbyte(logLine: string) {
  let deliver: (data: string) => void = () => undefined;
  const identity = JSON.stringify({
    mac: AMBYTE_MAC,
    thing_name: "ambyte_bench",
    fw: "2.10.0",
    contract: 1,
    schedule: { source: "NONE", sha256: null, workbookVersionId: null, script_version: null },
    capabilities: ["identity"],
  });
  const answers: Partial<Record<string, string>> = {
    "hello\r\n": `${logLine}\r\n`,
    "\r\n": "\r\nambyte> ",
    "identity\r\n": `identity\r\n\r\r\n${identity}\r\r\nambyte> `,
  };

  return {
    ...makeAdapter(),
    onDataReceived: (callback: (data: string) => void) => {
      deliver = callback;
    },
    send: vi.fn((text: string) => {
      const answer = answers[text];
      if (answer !== undefined) setTimeout(() => deliver(answer), 0);
      return Promise.resolve();
    }),
  };
}

interface ActualIdentify {
  identifyDevice: (
    transport: ITransportAdapter,
    options?: IdentifyDeviceOptions,
  ) => Promise<IdentifiedDevice>;
}

/** A reply that arrives only when the test says, as an Ambyte's prompt does after its restart. */
function later<T>() {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

function wire(...units: Plugged[]) {
  mockSerialConnect.mockImplementation((port) => {
    const unit = units.find((candidate) => candidate.port === port);
    return Promise.resolve(unit?.adapter);
  });
  mockIdentifyDevice.mockImplementation((adapter) => {
    const unit = units.find((candidate) => candidate.adapter === adapter);
    return Promise.resolve(unit?.identified);
  });
}

describe("useIotGroupConnections", () => {
  // A port that would not open logs the browser's words; the failing cases expect that.
  let consoleError: MockInstance<typeof console.error>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockRequestPort.mockReset();
    mockKnownPorts.mockReset();
    mockSerialConnect.mockReset();
    mockIdentifyDevice.mockReset();
    mockReadSerialOverInfo.mockReset().mockResolvedValue(undefined);
    window.history.replaceState({}, "", "/");
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it("connects one unit per pick and says Bluetooth only for a port with a service class", async () => {
    const usb = plug("minipar", "A4:CF:12:6B:3E:01");
    const paired = plug("multispeq", "a1b2c3d4", { bluetoothServiceClassId: 0x1101 });
    wire(usb, paired);
    mockRequestPort.mockResolvedValueOnce(usb.port).mockResolvedValueOnce(paired.port);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    await act(() => result.current.connect("serial"));

    expect(result.current.units.map((unit) => unit.link)).toEqual(["usb", "bluetooth"]);
    expect(result.current.units.map((unit) => unit.source)).toEqual([
      { kind: "serial", port: usb.port },
      { kind: "serial", port: paired.port },
    ]);
    expect(
      result.current.units.map((unit) =>
        unit.state.kind === "connected" ? unit.state.serial : "",
      ),
    ).toEqual(["A4:CF:12:6B:3E:01", "a1b2c3d4"]);
  });

  it("asks an Ambit for its serial over INFO, as Write to device does", async () => {
    const ambit = plug("ambit");
    wire(ambit);
    mockRequestPort.mockResolvedValueOnce(ambit.port);
    mockReadSerialOverInfo.mockResolvedValueOnce("98:3D:AE:01:02:03");

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(mockReadSerialOverInfo).toHaveBeenCalledWith(ambit.connector, "ambit");
    expect(result.current.units[0]?.state).toMatchObject({
      kind: "connected",
      serial: "98:3D:AE:01:02:03",
    });
  });

  it("adds no unit and says nothing when the list is closed without a pick", async () => {
    mockRequestPort.mockRejectedValueOnce(new ChooserClosedError());

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(result.current.units).toEqual([]);
    expect(result.current.pickError).toBeNull();
  });

  it("shows a port another program holds as failed for that reason, on its own row", async () => {
    const busy = plug("minipar", "A4:CF:12:6B:3E:01");
    mockRequestPort.mockResolvedValueOnce(busy.port);
    mockSerialConnect.mockRejectedValueOnce(new SerialPortInUseError());

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(result.current.units[0]?.state).toMatchObject({ kind: "failed", reason: "portInUse" });
  });

  it("never opens a port a flash still runs on, and opens it on Try again once that has ended", async () => {
    const flashing = plug("minipar", "A4:CF:12:6B:3E:01");
    wire(flashing);
    mockRequestPort.mockResolvedValueOnce(flashing.port);
    const isRunningOn = vi.spyOn(BenchFlashSession, "isRunningOn").mockReturnValue(true);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(result.current.units[0]?.state).toEqual({ kind: "failed", reason: "portFlashing" });
    expect(isRunningOn).toHaveBeenCalledWith(flashing.port);
    expect(mockSerialConnect).not.toHaveBeenCalled();

    isRunningOn.mockRestore();
    await act(() => result.current.reopen(result.current.units[0]?.id ?? ""));

    expect(result.current.units[0]?.state).toMatchObject({ kind: "connected" });
  });

  it("shows any other failure to open as one that would not open, and logs the browser's words", async () => {
    const lost = plug("minipar", "A4:CF:12:6B:3E:01");
    const error = new Error("The device has been lost.");
    mockRequestPort.mockResolvedValueOnce(lost.port);
    mockSerialConnect.mockRejectedValueOnce(error);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(result.current.units[0]?.state).toEqual({ kind: "failed", reason: "openFailed" });
    expect(consoleError).toHaveBeenCalledWith(expect.any(String), error);
  });

  it("opens a failed port again on its own row when it is picked again", async () => {
    const unit = plug("minipar", "A4:CF:12:6B:3E:01");
    wire(unit);
    mockSerialConnect.mockRejectedValueOnce(new SerialPortInUseError());
    mockRequestPort.mockResolvedValue(unit.port);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    const id = result.current.units[0]?.id;
    await act(() => result.current.connect("serial"));

    expect(result.current.units).toHaveLength(1);
    expect(result.current.units[0]?.id).toBe(id);
    expect(result.current.units[0]?.state).toMatchObject({ kind: "connected" });
  });

  it("connects a failed unit on Try again, without the list", async () => {
    const unit = plug("minipar", "A4:CF:12:6B:3E:01");
    wire(unit);
    mockSerialConnect.mockRejectedValueOnce(new SerialPortInUseError());
    mockRequestPort.mockResolvedValueOnce(unit.port);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    await act(() => result.current.reopen(result.current.units[0]?.id ?? ""));

    expect(mockRequestPort).toHaveBeenCalledTimes(1);
    expect(result.current.units[0]?.state).toMatchObject({ kind: "connected" });
  });

  it("drops a failed unit's row on Remove", async () => {
    const unit = plug("minipar", "A4:CF:12:6B:3E:01");
    mockSerialConnect.mockRejectedValueOnce(new SerialPortInUseError());
    mockRequestPort.mockResolvedValueOnce(unit.port);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    await act(() => result.current.remove(result.current.units[0]?.id ?? ""));

    expect(result.current.units).toEqual([]);
  });

  it("returns only the unplugged unit, and keeps the others open", async () => {
    const first = plug("minipar", "A4:CF:12:6B:3E:01");
    const second = plug("minipar", "A4:CF:12:6B:3E:02");
    wire(first, second);
    mockRequestPort.mockResolvedValueOnce(first.port).mockResolvedValueOnce(second.port);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    await act(() => result.current.connect("serial"));
    act(() => {
      first.adapter.emitStatus(false);
    });

    expect(result.current.units.map((unit) => unit.source)).toEqual([
      { kind: "serial", port: second.port },
    ]);
    expect(second.connector.destroy).not.toHaveBeenCalled();
    expect(result.current.units.map((unit) => result.current.isConnected(unit.id))).toEqual([true]);
  });

  it("closes an unplugged unit's port once, so the port opens again when it is chosen", async () => {
    const unit = plug("minipar", "A4:CF:12:6B:3E:01");
    wire(unit);
    mockRequestPort.mockResolvedValue(unit.port);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    act(() => unit.adapter.emitStatus(false));

    expect(unit.connector.destroy).toHaveBeenCalledTimes(1);

    await act(() => result.current.connect("serial"));

    expect(result.current.units.map((row) => row.state.kind)).toEqual(["connected"]);
  });

  it("keeps a unit it closed itself, with its port, and opens it again without the list", async () => {
    const unit = plug("minipar", "A4:CF:12:6B:3E:01");
    wire(unit);
    mockRequestPort.mockResolvedValueOnce(unit.port);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    const id = result.current.units[0]?.id ?? "";
    expect(result.current.isConnected(id)).toBe(true);
    await act(() => result.current.close(id));

    expect(unit.connector.destroy).toHaveBeenCalled();
    expect(result.current.units).toHaveLength(1);
    expect(result.current.units[0]?.state).toEqual({ kind: "closed" });
    expect(result.current.isConnected(id)).toBe(false);

    await act(() => result.current.reopen(id));

    expect(mockRequestPort).toHaveBeenCalledTimes(1);
    expect(mockSerialConnect).toHaveBeenLastCalledWith(unit.port);
    expect(result.current.units[0]?.state).toMatchObject({ kind: "connected" });
    expect(result.current.isConnected(id)).toBe(true);
  });

  it("opens a closed unit again on the port it came back on, keeping that port", async () => {
    const before = plug("ambit", "94:A9:90:1C:2B:3D");
    const returned = {
      readable: null,
      writable: null,
      open: () => Promise.resolve(),
      close: () => Promise.resolve(),
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      setSignals: () => Promise.resolve(),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    const after = { ...plug("ambit", "94:A9:90:1C:2B:3D"), port: returned };
    wire(before, after);
    mockRequestPort.mockResolvedValueOnce(before.port);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    const id = result.current.units[0]?.id ?? "";
    await act(() => result.current.close(id));
    await act(() => result.current.reopen(id, after.port));

    expect(mockSerialConnect).toHaveBeenLastCalledWith(after.port);
    expect(result.current.units).toHaveLength(1);
    expect(result.current.units[0]).toMatchObject({
      id,
      source: { kind: "serial", port: after.port },
      state: { kind: "connected" },
    });
  });

  it("keeps a reopened unit when its earlier connection reports closing late", async () => {
    const earlier = plug("minipar", "A4:CF:12:6B:3E:01");
    const later = plug("minipar", "A4:CF:12:6B:3E:01");
    let finishClose: (() => void) | undefined;
    earlier.connector.destroy.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishClose = () => {
            earlier.adapter.emitStatus(false);
            resolve();
          };
        }),
    );
    mockRequestPort.mockResolvedValueOnce(earlier.port);
    mockSerialConnect.mockResolvedValueOnce(earlier.adapter).mockResolvedValueOnce(later.adapter);
    mockIdentifyDevice.mockImplementation((adapter) =>
      Promise.resolve(adapter === earlier.adapter ? earlier.identified : later.identified),
    );

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    const id = result.current.units[0]?.id ?? "";
    let closing: Promise<void> | undefined;
    act(() => {
      closing = result.current.close(id);
    });
    await act(() => result.current.reopen(id));
    await act(async () => {
      finishClose?.();
      await closing;
    });

    expect(result.current.units).toHaveLength(1);
    expect(result.current.units[0]?.state).toMatchObject({
      kind: "connected",
      driver: later.connector,
    });
  });

  it("identifies the ports it reconnects in parallel, so a silent one holds up only itself", async () => {
    const silent = plug("minipar", "A4:CF:12:6B:3E:01");
    const quick = plug("minipar", "A4:CF:12:6B:3E:02");
    wire(silent, quick);
    mockIdentifyDevice.mockImplementation((adapter) =>
      adapter === quick.adapter
        ? Promise.resolve(quick.identified)
        : new Promise(() => {
            // a unit that never answers
          }),
    );
    mockKnownPorts.mockResolvedValueOnce([silent.port, quick.port]);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    act(() => {
      void result.current.reconnectKnown(() => true, USB_ONLY);
    });

    await waitFor(() => {
      expect(result.current.units.map((unit) => unit.state.kind)).toEqual([
        "identifying",
        "connected",
      ]);
    });
    expect(mockRequestPort).not.toHaveBeenCalled();
  });

  it("closes again each reconnected port whose serial fits no member", async () => {
    const member = plug("minipar", "A4:CF:12:6B:3E:01");
    const stranger = plug("minipar", "A4:CF:12:6B:3E:99");
    wire(member, stranger);
    mockKnownPorts.mockResolvedValueOnce([member.port, stranger.port]);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() =>
      result.current.reconnectKnown(
        (family, serial) => family === "minipar" && serial === "A4:CF:12:6B:3E:01",
        USB_ONLY,
      ),
    );

    expect(result.current.units.map((unit) => unit.source)).toEqual([
      { kind: "serial", port: member.port },
    ]);
    expect(stranger.connector.destroy).toHaveBeenCalled();
    expect(member.connector.destroy).not.toHaveBeenCalled();
  });

  it("counts the ports it could not open when it reconnects, and drops them", async () => {
    const member = plug("minipar", "A4:CF:12:6B:3E:01");
    const stranger = plug("minipar", "A4:CF:12:6B:3E:99");
    const busy = plug("minipar", "A4:CF:12:6B:3E:02");
    wire(member, stranger);
    mockSerialConnect.mockImplementation((port) => {
      if (port === busy.port) return Promise.reject(new SerialPortInUseError());
      return Promise.resolve(port === member.port ? member.adapter : stranger.adapter);
    });
    mockKnownPorts.mockResolvedValueOnce([member.port, stranger.port, busy.port]);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    let unopened = 0;
    await act(async () => {
      unopened = await result.current.reconnectKnown(
        (family, serial) => family === "minipar" && serial === "A4:CF:12:6B:3E:01",
        USB_ONLY,
      );
    });

    expect(unopened).toBe(1);
    expect(result.current.units.map((unit) => unit.source)).toEqual([
      { kind: "serial", port: member.port },
    ]);
  });

  it("keeps the row of a port a flash still runs on when it reconnects, and does not count it as unopened", async () => {
    const flashing = plug("minipar", "A4:CF:12:6B:3E:01");
    mockKnownPorts.mockResolvedValueOnce([flashing.port]);
    const isRunningOn = vi.spyOn(BenchFlashSession, "isRunningOn").mockReturnValue(true);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    let unopened: number | undefined;
    await act(async () => {
      unopened = await result.current.reconnectKnown(() => false, USB_ONLY);
    });

    expect(unopened).toBe(0);
    expect(result.current.units).toMatchObject([
      { state: { kind: "failed", reason: "portFlashing" } },
    ]);
    expect(mockSerialConnect).not.toHaveBeenCalled();

    isRunningOn.mockRestore();
  });

  it("never opens a paired Bluetooth port for a group without a MultispeQ", async () => {
    const usb = plug("minipar", "A4:CF:12:6B:3E:01");
    const paired = plug("multispeq", "a1b2c3d4", { bluetoothServiceClassId: 0x1101 });
    wire(usb, paired);
    mockKnownPorts.mockResolvedValueOnce([usb.port, paired.port]);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.reconnectKnown(() => true, USB_ONLY));

    expect(mockSerialConnect).toHaveBeenCalledWith(usb.port);
    expect(mockSerialConnect).not.toHaveBeenCalledWith(paired.port);
  });

  it("opens a paired Bluetooth port for a group with a MultispeQ", async () => {
    const paired = plug("multispeq", "a1b2c3d4", { bluetoothServiceClassId: 0x1101 });
    wire(paired);
    mockKnownPorts.mockResolvedValueOnce([paired.port]);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.reconnectKnown(() => true, { opensBluetooth: true }));

    expect(mockSerialConnect).toHaveBeenCalledWith(paired.port);
    expect(result.current.units.map((unit) => unit.link)).toEqual(["bluetooth"]);
  });

  it("drops a closed unit on Remove, so Reconnect opens its port again", async () => {
    const unit = plug("ambit", "94:A9:90:1C:2B:3D");
    wire(unit);
    mockRequestPort.mockResolvedValueOnce(unit.port);
    mockKnownPorts.mockResolvedValueOnce([unit.port]);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    const id = result.current.units[0]?.id ?? "";
    await act(() => result.current.close(id));
    await act(() => result.current.remove(id));

    expect(result.current.units).toEqual([]);

    await act(() => result.current.reconnectKnown(() => true, USB_ONLY));

    expect(mockSerialConnect).toHaveBeenCalledTimes(2);
    expect(mockSerialConnect).toHaveBeenLastCalledWith(unit.port);
    expect(result.current.units).toHaveLength(1);
    expect(result.current.units[0]?.id).not.toBe(id);
    expect(result.current.units[0]?.state).toMatchObject({ kind: "connected" });
  });

  it("leaves alone the ports it already holds when it reconnects", async () => {
    const unit = plug("minipar", "A4:CF:12:6B:3E:01");
    wire(unit);
    mockRequestPort.mockResolvedValueOnce(unit.port);
    mockKnownPorts.mockResolvedValueOnce([unit.port]);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    await act(() => result.current.reconnectKnown(() => true, USB_ONLY));

    expect(result.current.units).toHaveLength(1);
    expect(mockSerialConnect).toHaveBeenCalledTimes(1);
  });

  it("tries a failed unit's port again on its own row when it reconnects", async () => {
    const unit = plug("minipar", "A4:CF:12:6B:3E:01");
    wire(unit);
    mockSerialConnect.mockRejectedValueOnce(new SerialPortInUseError());
    mockRequestPort.mockResolvedValueOnce(unit.port);
    mockKnownPorts.mockResolvedValueOnce([unit.port]);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    const id = result.current.units[0]?.id;
    await act(() => result.current.reconnectKnown(() => false, USB_ONLY));

    expect(result.current.units).toHaveLength(1);
    expect(result.current.units[0]?.id).toBe(id);
    expect(result.current.units[0]?.state).toMatchObject({ kind: "connected" });
  });

  it("closes every connection when the page goes", async () => {
    const first = plug("minipar", "A4:CF:12:6B:3E:01");
    const second = plug("ambit", "98:3D:AE:01:02:03");
    wire(first, second);
    mockRequestPort.mockResolvedValueOnce(first.port).mockResolvedValueOnce(second.port);

    const { result, unmount } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    await act(() => result.current.connect("serial"));
    unmount();

    expect(first.connector.destroy).toHaveBeenCalled();
    expect(second.connector.destroy).toHaveBeenCalled();
  });

  it("connects the mock units behind the real drivers under ?mockDevices", async () => {
    window.history.replaceState({}, "", "/?mockDevices=minipar,multispeq");
    const minipar = plug("minipar", "02:00:00:00:00:01");
    mockIdentifyDevice.mockResolvedValueOnce(minipar.identified);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("mock"));

    expect(mockIdentifyDevice.mock.calls[0]?.[0]).toBeInstanceOf(MockTransportAdapter);
    expect(result.current.units[0]?.source).toEqual({ kind: "mock", index: 1, family: "minipar" });
    expect(mockRequestPort).not.toHaveBeenCalled();
  });

  it("identifies every port with an Ambyte recognised by its prompt, and matches it by its MAC", async () => {
    const ambyte = plug("ambyte", AMBYTE_MAC);
    const driver = ambyteConsole();
    const identified = { ...ambyte.identified, connector: driver };
    mockRequestPort.mockResolvedValueOnce(ambyte.port);
    mockSerialConnect.mockResolvedValueOnce(ambyte.adapter);
    mockIdentifyDevice.mockResolvedValueOnce(identified);

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(mockIdentifyDevice).toHaveBeenCalledWith(
      ambyte.adapter,
      expect.objectContaining({ recogniseAmbyte: true }),
    );
    expect(result.current.units[0]?.state).toMatchObject({
      kind: "connected",
      family: "ambyte",
      serial: AMBYTE_MAC,
    });
    expect(result.current.units[0]?.state).not.toHaveProperty("refusal");
  });

  it("asks a connected Ambyte for its MAC again, and has none for one that is silent or gone", async () => {
    const ambyte = plug("ambyte", AMBYTE_MAC);
    const driver = ambyteConsole("02:AB:CD:EF:01:24");
    mockRequestPort.mockResolvedValueOnce(ambyte.port);
    mockSerialConnect.mockResolvedValueOnce(ambyte.adapter);
    mockIdentifyDevice.mockResolvedValueOnce({ ...ambyte.identified, connector: driver });
    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));
    const { id } = result.current.units[0];

    expect(await result.current.readSerial(id)).toBe("02:AB:CD:EF:01:24");

    vi.mocked(driver.getDeviceIdentity).mockRejectedValueOnce(new Error("No reply"));
    expect(await result.current.readSerial(id)).toBeUndefined();

    act(() => ambyte.adapter.emitStatus(false));
    expect(await result.current.readSerial(id)).toBeUndefined();
  });

  it.each([
    [
      new AmbyteRefusal("identity", "unsupported", "Unrecognized command"),
      { code: "identityUnsupported", unitMessage: "Unrecognized command" },
    ],
    [
      new AmbyteRefusal("identity", "failed", "identity: snapshot busy"),
      { code: "identityFailed", unitMessage: "identity: snapshot busy" },
    ],
    [new AmbyteTransportError("identity has an invalid MAC"), { code: "identityUnreadable" }],
  ])(
    "asks an Ambyte whose handshake brought no MAC again, and says why it gave none",
    async (error, refusal) => {
      const ambyte = plug("ambyte");
      const driver = ambyteConsole();
      vi.mocked(driver.getDeviceIdentity).mockRejectedValueOnce(error);
      mockRequestPort.mockResolvedValueOnce(ambyte.port);
      mockSerialConnect.mockResolvedValueOnce(ambyte.adapter);
      mockIdentifyDevice.mockResolvedValueOnce({ ...ambyte.identified, connector: driver });

      const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
      await act(() => result.current.connect("serial"));

      expect(result.current.units[0]?.state).toMatchObject({
        kind: "connected",
        family: "ambyte",
        serial: undefined,
        refusal,
      });
    },
  );

  it("waits for a silent USB port in a group with Ambytes to start as one, and matches it by its MAC", async () => {
    const silent = plugSilent();
    const restart = later<unknown>();
    const driver = ambyteConsole();
    wireSilent(silent, () => restart.promise);

    const { result } = renderHook(() => useIotGroupConnections(WITH_AMBYTE));
    act(() => {
      void result.current.connect("serial");
    });

    await waitFor(() => {
      expect(result.current.units[0]?.state).toEqual({ kind: "starting", seconds: 45 });
    });
    expect(mockIdentifyDevice).toHaveBeenLastCalledWith(silent.adapter, {
      assumeFamily: "ambyte",
    });

    await act(async () => {
      restart.settle(assumedAmbyte(driver));
      await restart.promise;
    });

    await waitFor(() => {
      expect(result.current.units[0]?.state).toMatchObject({
        kind: "connected",
        family: "ambyte",
        serial: AMBYTE_MAC,
        driver,
      });
    });
    expect(silent.adapter.disconnect).not.toHaveBeenCalled();
  });

  it("ends the wait for a unit that never shows its prompt with that reason, on the raw connector", async () => {
    const silent = plugSilent();
    const driver = ambyteConsole();
    vi.mocked(driver.waitForConsole).mockRejectedValueOnce(
      new AmbyteTransportError("No Ambyte console answered within 2s"),
    );
    wireSilent(silent, () => Promise.resolve(assumedAmbyte(driver)));

    const { result } = renderHook(() => useIotGroupConnections(WITH_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(result.current.units[0]?.state).toMatchObject({
      kind: "connected",
      family: "generic",
      serial: undefined,
      driver: silent.connector,
      refusal: { code: "noPrompt", seconds: 45 },
    });
    expect(silent.connector.initialize).toHaveBeenCalledWith(silent.adapter);
    expect(driver.getDeviceIdentity).not.toHaveBeenCalled();
  });

  it("never asks a silent port again as an Ambyte in a group without Ambytes", async () => {
    const silent = plugSilent();
    wireSilent(silent, () => Promise.resolve(assumedAmbyte(ambyteConsole())));

    const { result } = renderHook(() => useIotGroupConnections(NO_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(mockIdentifyDevice).toHaveBeenCalledTimes(1);
    expect(result.current.units[0]?.state).toMatchObject({
      kind: "connected",
      family: "generic",
      driver: silent.connector,
    });
    expect(result.current.units[0]?.state).not.toHaveProperty("refusal");
  });

  it("never asks a silent Bluetooth port again as an Ambyte, which connects over USB only", async () => {
    const silent = plugSilent({ bluetoothServiceClassId: 0x1101 });
    wireSilent(silent, () => Promise.resolve(assumedAmbyte(ambyteConsole())));

    const { result } = renderHook(() => useIotGroupConnections(WITH_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(mockIdentifyDevice).toHaveBeenCalledTimes(1);
    expect(result.current.units[0]?.state).toMatchObject({ kind: "connected", family: "generic" });
  });

  it("asks a unit that first answered with a boot log line saying ready again as an Ambyte", async () => {
    const { identifyDevice } = await vi.importActual<ActualIdentify>("@repo/iot");
    const unit = bootingAmbyte("I (5321) app_main: Persistence layer ready (internal store)");
    const port = makePort();
    mockRequestPort.mockResolvedValueOnce(port);
    mockSerialConnect.mockResolvedValueOnce(unit);
    mockIdentifyDevice.mockImplementation((_adapter, options) => identifyDevice(unit, options));

    const { result } = renderHook(() => useIotGroupConnections(WITH_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(mockIdentifyDevice).toHaveBeenLastCalledWith(unit, { assumeFamily: "ambyte" });
    expect(result.current.units[0]?.state).toMatchObject({
      kind: "connected",
      family: "ambyte",
      serial: AMBYTE_MAC,
    });
    expect(unit.send).toHaveBeenCalledWith("identity\r\n");
  }, 10_000);

  it("never asks a device that named itself over hello again as an Ambyte", async () => {
    const named = plugSilent();
    named.identified.info = { family: "generic", name: "CO2Dot", raw: {} };
    wireSilent(named, () => Promise.resolve(assumedAmbyte(ambyteConsole())));

    const { result } = renderHook(() => useIotGroupConnections(WITH_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(mockIdentifyDevice).toHaveBeenCalledTimes(1);
    expect(result.current.units[0]?.state).toMatchObject({ kind: "connected", family: "generic" });
  });

  it("drops the row of a port unplugged while its unit starts, as any unplug does, and logs nothing", async () => {
    const silent = plugSilent();
    const driver = ambyteConsole();
    vi.mocked(driver.waitForConsole).mockRejectedValueOnce(
      new AmbyteTransportError("USB write failed: The device has been lost."),
    );
    wireSilent(silent, () => {
      silent.adapter.isConnected.mockReturnValue(false);
      return Promise.resolve(assumedAmbyte(driver));
    });

    const { result } = renderHook(() => useIotGroupConnections(WITH_AMBYTE));
    await act(() => result.current.connect("serial"));

    expect(result.current.units).toEqual([]);
    expect(silent.adapter.disconnect).toHaveBeenCalled();
    expect(silent.connector.initialize).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("closes a port still waiting for its unit to start when the page goes, and logs no failure", async () => {
    const silent = plugSilent();
    const restart = later<unknown>();
    wireSilent(silent, () => restart.promise);
    silent.adapter.disconnect.mockImplementation(() => {
      silent.adapter.isConnected.mockReturnValue(false);
      return Promise.resolve();
    });

    const { result, unmount } = renderHook(() => useIotGroupConnections(WITH_AMBYTE));
    act(() => {
      void result.current.connect("serial");
    });
    await waitFor(() => {
      expect(result.current.units[0]?.state.kind).toBe("starting");
    });
    unmount();

    expect(silent.adapter.disconnect).toHaveBeenCalled();

    const driver = ambyteConsole();
    restart.settle(assumedAmbyte(driver));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(driver.destroy).toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });
});
