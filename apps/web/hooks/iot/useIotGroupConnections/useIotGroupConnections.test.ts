import { act, renderHook, waitFor } from "@/test/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import { MockTransportAdapter } from "~/lib/iot/mock-devices";

import type { SensorFamily } from "@repo/iot";
import { SerialPortInUseError } from "@repo/iot/transport/web";

import { useIotGroupConnections } from "./useIotGroupConnections";

const mockRequestPort = vi.fn<() => Promise<unknown>>();
const mockKnownPorts = vi.fn<() => Promise<unknown[]>>();
const mockSerialConnect = vi.fn<(port: unknown) => Promise<unknown>>();
const mockIdentifyDevice = vi.fn<(adapter: unknown) => Promise<unknown>>();
const mockReadSerialOverInfo = vi.fn<(driver: unknown, family: string) => Promise<unknown>>();

vi.mock("@repo/iot/transport/web", () => ({
  WebSerialAdapter: {
    requestPort: () => mockRequestPort(),
    knownPorts: () => mockKnownPorts(),
    connect: (port: unknown) => mockSerialConnect(port),
  },
  WebBluetoothAdapter: { requestDevice: vi.fn(), connect: vi.fn() },
  SerialPortInUseError: class SerialPortInUseError extends Error {},
}));

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  identifyDevice: (adapter: unknown) => mockIdentifyDevice(adapter),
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

    const { result } = renderHook(() => useIotGroupConnections());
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

    const { result } = renderHook(() => useIotGroupConnections());
    await act(() => result.current.connect("serial"));

    expect(mockReadSerialOverInfo).toHaveBeenCalledWith(ambit.connector, "ambit");
    expect(result.current.units[0]?.state).toMatchObject({
      kind: "connected",
      serial: "98:3D:AE:01:02:03",
    });
  });

  it("adds no unit and says nothing when the list is closed without a pick", async () => {
    mockRequestPort.mockRejectedValueOnce(new DOMException("No port selected", "NotFoundError"));

    const { result } = renderHook(() => useIotGroupConnections());
    await act(() => result.current.connect("serial"));

    expect(result.current.units).toEqual([]);
    expect(result.current.pickError).toBeNull();
  });

  it("shows a port another program holds as failed for that reason, on its own row", async () => {
    const busy = plug("minipar", "A4:CF:12:6B:3E:01");
    mockRequestPort.mockResolvedValueOnce(busy.port);
    mockSerialConnect.mockRejectedValueOnce(new SerialPortInUseError());

    const { result } = renderHook(() => useIotGroupConnections());
    await act(() => result.current.connect("serial"));

    expect(result.current.units[0]?.state).toMatchObject({ kind: "failed", reason: "portInUse" });
  });

  it("shows any other failure to open as one that would not open, and logs the browser's words", async () => {
    const lost = plug("minipar", "A4:CF:12:6B:3E:01");
    const error = new Error("The device has been lost.");
    mockRequestPort.mockResolvedValueOnce(lost.port);
    mockSerialConnect.mockRejectedValueOnce(error);

    const { result } = renderHook(() => useIotGroupConnections());
    await act(() => result.current.connect("serial"));

    expect(result.current.units[0]?.state).toEqual({ kind: "failed", reason: "openFailed" });
    expect(consoleError).toHaveBeenCalledWith(expect.any(String), error);
  });

  it("opens a failed port again on its own row when it is picked again", async () => {
    const unit = plug("minipar", "A4:CF:12:6B:3E:01");
    wire(unit);
    mockSerialConnect.mockRejectedValueOnce(new SerialPortInUseError());
    mockRequestPort.mockResolvedValue(unit.port);

    const { result } = renderHook(() => useIotGroupConnections());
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

    const { result } = renderHook(() => useIotGroupConnections());
    await act(() => result.current.connect("serial"));
    await act(() => result.current.reopen(result.current.units[0]?.id ?? ""));

    expect(mockRequestPort).toHaveBeenCalledTimes(1);
    expect(result.current.units[0]?.state).toMatchObject({ kind: "connected" });
  });

  it("drops a failed unit's row on Remove", async () => {
    const unit = plug("minipar", "A4:CF:12:6B:3E:01");
    mockSerialConnect.mockRejectedValueOnce(new SerialPortInUseError());
    mockRequestPort.mockResolvedValueOnce(unit.port);

    const { result } = renderHook(() => useIotGroupConnections());
    await act(() => result.current.connect("serial"));
    await act(() => result.current.remove(result.current.units[0]?.id ?? ""));

    expect(result.current.units).toEqual([]);
  });

  it("returns only the unplugged unit, and keeps the others open", async () => {
    const first = plug("minipar", "A4:CF:12:6B:3E:01");
    const second = plug("minipar", "A4:CF:12:6B:3E:02");
    wire(first, second);
    mockRequestPort.mockResolvedValueOnce(first.port).mockResolvedValueOnce(second.port);

    const { result } = renderHook(() => useIotGroupConnections());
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

  it("keeps a unit it closed itself, with its port, and opens it again without the list", async () => {
    const unit = plug("minipar", "A4:CF:12:6B:3E:01");
    wire(unit);
    mockRequestPort.mockResolvedValueOnce(unit.port);

    const { result } = renderHook(() => useIotGroupConnections());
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

    const { result } = renderHook(() => useIotGroupConnections());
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

    const { result } = renderHook(() => useIotGroupConnections());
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

    const { result } = renderHook(() => useIotGroupConnections());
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

    const { result } = renderHook(() => useIotGroupConnections());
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

    const { result } = renderHook(() => useIotGroupConnections());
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

  it("never opens a paired Bluetooth port for a group without a MultispeQ", async () => {
    const usb = plug("minipar", "A4:CF:12:6B:3E:01");
    const paired = plug("multispeq", "a1b2c3d4", { bluetoothServiceClassId: 0x1101 });
    wire(usb, paired);
    mockKnownPorts.mockResolvedValueOnce([usb.port, paired.port]);

    const { result } = renderHook(() => useIotGroupConnections());
    await act(() => result.current.reconnectKnown(() => true, USB_ONLY));

    expect(mockSerialConnect).toHaveBeenCalledWith(usb.port);
    expect(mockSerialConnect).not.toHaveBeenCalledWith(paired.port);
  });

  it("opens a paired Bluetooth port for a group with a MultispeQ", async () => {
    const paired = plug("multispeq", "a1b2c3d4", { bluetoothServiceClassId: 0x1101 });
    wire(paired);
    mockKnownPorts.mockResolvedValueOnce([paired.port]);

    const { result } = renderHook(() => useIotGroupConnections());
    await act(() => result.current.reconnectKnown(() => true, { opensBluetooth: true }));

    expect(mockSerialConnect).toHaveBeenCalledWith(paired.port);
    expect(result.current.units.map((unit) => unit.link)).toEqual(["bluetooth"]);
  });

  it("drops a closed unit on Remove, so Reconnect opens its port again", async () => {
    const unit = plug("ambit", "94:A9:90:1C:2B:3D");
    wire(unit);
    mockRequestPort.mockResolvedValueOnce(unit.port);
    mockKnownPorts.mockResolvedValueOnce([unit.port]);

    const { result } = renderHook(() => useIotGroupConnections());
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

    const { result } = renderHook(() => useIotGroupConnections());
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

    const { result } = renderHook(() => useIotGroupConnections());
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

    const { result, unmount } = renderHook(() => useIotGroupConnections());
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

    const { result } = renderHook(() => useIotGroupConnections());
    await act(() => result.current.connect("mock"));

    expect(mockIdentifyDevice.mock.calls[0]?.[0]).toBeInstanceOf(MockTransportAdapter);
    expect(result.current.units[0]?.source).toEqual({ kind: "mock", index: 1, family: "minipar" });
    expect(mockRequestPort).not.toHaveBeenCalled();
  });
});
