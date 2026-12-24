import { PortFlashingError } from "@/hooks/iot/useBenchFlash/running-flashes";
import { renderHook, act } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach } from "vitest";

import type { CommandResult, DeviceIdentity } from "@repo/iot";
import { ChooserClosedError, WebSerialAdapter } from "@repo/iot/transport/web";
import type { SerialPort } from "@repo/iot/transport/web";

import { useIotConnections } from "./useIotConnections";

const mockCreateAdapter = vi.fn();
const mockIdentifyDevice = vi.fn();
const mockToast = vi.fn();

vi.mock("../useIotCommunication/useIotCommunication", () => ({
  createAdapter: (...args: unknown[]) => mockCreateAdapter(...args) as unknown,
}));

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  identifyDevice: (...args: unknown[]) => mockIdentifyDevice(...args) as unknown,
}));

vi.mock("@repo/ui/hooks/use-toast", () => ({
  toast: (...args: unknown[]) => mockToast(...args) as unknown,
}));

interface FakeAdapter {
  onStatusChanged: ReturnType<typeof vi.fn>;
  onDataReceived: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  emitStatus: (connected: boolean) => void;
}

function makeAdapter(): FakeAdapter {
  let statusCb: ((connected: boolean) => void) | undefined;
  return {
    onStatusChanged: vi.fn((cb: (connected: boolean) => void) => {
      statusCb = cb;
    }),
    onDataReceived: vi.fn(),
    disconnect: vi.fn().mockResolvedValue(undefined),
    emitStatus: (connected: boolean) => statusCb?.(connected),
  };
}

function makeConnector() {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  };
}

/** Queue an identifyDevice resolution: family + optional name + a fresh connector. */
function identifyAs(family: DeviceIdentity["family"], name?: string) {
  const connector = makeConnector();
  mockIdentifyDevice.mockResolvedValueOnce({
    family,
    info: { family, name, raw: {} },
    connector,
  });
  return connector;
}

describe("useIotConnections", () => {
  beforeEach(() => {
    mockCreateAdapter.mockReset();
    mockIdentifyDevice.mockReset();
    mockToast.mockReset();
    window.history.replaceState({}, "", "/");
  });

  it("accumulates devices with numbered labels in connect order", async () => {
    const adapters = [makeAdapter(), makeAdapter()];
    mockCreateAdapter.mockResolvedValueOnce(adapters[0]).mockResolvedValueOnce(adapters[1]);
    identifyAs("multispeq");
    identifyAs("multispeq");

    const { result } = renderHook(() => useIotConnections("multispeq"));

    await act(() => result.current.connect("serial"));
    await act(() => result.current.connect("serial"));

    // No port handed, so the browser's chooser picks one.
    expect(mockCreateAdapter).toHaveBeenCalledWith("multispeq", "serial", undefined);
    expect(result.current.connections.map((c) => c.label)).toEqual(["Device #1", "Device #2"]);
    expect(result.current.connections.map((c) => c.family)).toEqual(["multispeq", "multispeq"]);
    expect(result.current.error).toBeNull();
    expect(mockToast).not.toHaveBeenCalled();
  });

  // A flasher takes the port for a while and hands it back to be opened again with no chooser.
  it("keeps the port a serial connection opened, and opens a port it is handed", async () => {
    const port: SerialPort = {
      readable: null,
      writable: null,
      open: () => Promise.resolve(),
      close: () => Promise.resolve(),
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      setSignals: () => Promise.resolve(),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    mockCreateAdapter.mockResolvedValue(new WebSerialAdapter(port));
    identifyAs("minipar");
    identifyAs("minipar");
    const { result } = renderHook(() => useIotConnections("minipar"));

    await act(() => result.current.connect("serial"));
    await act(() => result.current.connect("serial", port));

    expect(mockCreateAdapter).toHaveBeenLastCalledWith("minipar", "serial", port);
    expect(result.current.connections.map((c) => c.port)).toEqual([port, port]);
  });

  it("keeps a generic Ambyte connection command-only after the toolbar family changes", async () => {
    mockCreateAdapter.mockResolvedValue(makeAdapter());
    identifyAs("generic");
    identifyAs("generic");
    const { result, rerender } = renderHook((f: "ambyte" | "generic") => useIotConnections(f), {
      initialProps: "ambyte" as "ambyte" | "generic",
    });
    await act(() => result.current.connect("serial"));
    rerender("generic");
    await act(() => result.current.connect("serial"));
    expect(result.current.connections.map((c) => c.identity.commandsOnly)).toEqual([
      true,
      undefined,
    ]);
  });

  it("labels a device by its identified name and stores the identity", async () => {
    mockCreateAdapter.mockResolvedValue(makeAdapter());
    identifyAs("multispeq", "MultispeQ");

    const { result } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("serial"));

    expect(result.current.connections[0].label).toBe("MultispeQ");
    expect(result.current.connections[0].identity).toEqual({
      family: "multispeq",
      name: "MultispeQ",
      raw: {},
    });
  });

  it("lets the identified family outrank the toolbar family, with a toast", async () => {
    mockCreateAdapter.mockResolvedValue(makeAdapter());
    identifyAs("ambit", "NEW Name Here");

    const { result } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("serial"));

    expect(result.current.connections[0].family).toBe("ambit");
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "iot.deviceIdentity.otherFamily.title",
        description: "iot.deviceIdentity.otherFamily.description",
      }),
    );
  });

  it("connects mock devices without a browser adapter", async () => {
    identifyAs("multispeq", "Mock MultispeQ 1");

    const { result } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("mock"));

    expect(mockCreateAdapter).not.toHaveBeenCalled();
    expect(result.current.connections.map((c) => c.label)).toEqual(["Mock MultispeQ 1"]);
  });

  it("says nothing when the browser's list is closed without a choice", async () => {
    mockCreateAdapter.mockRejectedValue(new ChooserClosedError());

    const { result } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("serial"));

    expect(result.current.connections).toEqual([]);
    expect(result.current.error).toBeNull();
    expect(result.current.isConnecting).toBe(false);
  });

  it("records the error and releases the adapter when connect fails", async () => {
    const adapter = makeAdapter();
    mockCreateAdapter.mockResolvedValue(adapter);
    mockIdentifyDevice.mockRejectedValue(new Error("port is busy"));

    const { result } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("serial"));

    expect(result.current.connections).toHaveLength(0);
    expect(result.current.error).toBe("port is busy");
    expect(adapter.disconnect).toHaveBeenCalled();
  });

  it("says a flash runs on the port it was asked to open", async () => {
    mockCreateAdapter.mockRejectedValue(new PortFlashingError());

    const { result } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("serial"));

    expect(result.current.connections).toHaveLength(0);
    expect(result.current.error).toBe("iot.devices.firmware.flash.portFlashing");
  });

  it("disconnectDevice removes exactly that device and destroys its driver", async () => {
    const connectors = [identifyAs("multispeq", "Mock MultispeQ 1")];
    connectors.push(identifyAs("multispeq", "Mock MultispeQ 2"));

    const { result } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("mock"));
    await act(() => result.current.connect("mock"));

    const first = result.current.connections[0];
    await act(() => result.current.disconnectDevice(first.id));

    expect(result.current.connections.map((c) => c.label)).toEqual(["Mock MultispeQ 2"]);
    expect(connectors[0].destroy).toHaveBeenCalled();
    expect(connectors[1].destroy).not.toHaveBeenCalled();

    // Unknown ids are a no-op.
    await act(() => result.current.disconnectDevice("nope"));
    expect(result.current.connections).toHaveLength(1);
  });

  it("disconnectAll empties the registry and destroys every driver", async () => {
    const connectors = [identifyAs("multispeq"), identifyAs("multispeq")];

    const { result } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("mock"));
    await act(() => result.current.connect("mock"));

    await act(() => result.current.disconnectAll());

    expect(result.current.connections).toHaveLength(0);
    expect(connectors[0].destroy).toHaveBeenCalled();
    expect(connectors[1].destroy).toHaveBeenCalled();
  });

  it("drops only the reporting device when its transport disconnects", async () => {
    const adapters = [makeAdapter(), makeAdapter()];
    mockCreateAdapter.mockResolvedValueOnce(adapters[0]).mockResolvedValueOnce(adapters[1]);
    identifyAs("multispeq");
    identifyAs("multispeq");

    const { result } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("serial"));
    await act(() => result.current.connect("serial"));

    act(() => adapters[0].emitStatus(false));

    expect(result.current.connections.map((c) => c.label)).toEqual(["Device #2"]);
  });

  it("closes a lost device's port once, so the port can be chosen again", async () => {
    const adapter = makeAdapter();
    mockCreateAdapter.mockResolvedValue(adapter);
    const connector = identifyAs("multispeq");
    // Closing the transport reports false as the unplug before it did.
    connector.destroy.mockImplementation(() => {
      adapter.emitStatus(false);
      return Promise.reject(new Error("The device has been lost."));
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { result, unmount } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("serial"));

    await act(async () => {
      adapter.emitStatus(false);
      await Promise.resolve();
    });
    unmount();

    expect(connector.destroy).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  // A caller that rests other hardware through these drivers has to release them last;
  // cleanup runs in hook order, so this hook's own would otherwise get there first.
  it("leaves the drivers to a caller that asked to release them itself", async () => {
    const connector = identifyAs("multispeq");

    const { result, unmount } = renderHook(() =>
      useIotConnections("multispeq", { destroyOnUnmount: false }),
    );
    await act(() => result.current.connect("mock"));

    unmount();

    expect(connector.destroy).not.toHaveBeenCalled();
  });

  describe("for a caller that holds the unit against a device", () => {
    const INFO_REPLY = JSON.stringify({
      status: "success",
      data: { device_type: "ambit", device_id: "34:85:18:AB:CD:EF" },
    });

    /** An adapter that opened, and an Ambit behind it answering its serial as given. */
    function connectAmbit(answer: () => Promise<CommandResult>) {
      const isConnected = vi.fn(() => true);
      mockCreateAdapter.mockResolvedValue({ ...makeAdapter(), isConnected });
      const connector = { ...makeConnector(), execute: vi.fn(answer) };
      mockIdentifyDevice.mockResolvedValueOnce({
        family: "ambit",
        info: { family: "ambit", raw: {} },
        connector,
      });
      return { connector, isConnected };
    }

    it("asks an Ambit for the serial its hello leaves out, once, before it is connected", async () => {
      const { connector } = connectAmbit(() =>
        Promise.resolve({ success: true, data: INFO_REPLY }),
      );
      const { result } = renderHook(() => useIotConnections("ambit", { asksSerial: true }));

      await act(() => result.current.connect("serial"));

      expect(result.current.connections[0].identity.deviceId).toBe("34:85:18:AB:CD:EF");
      expect(connector.execute).toHaveBeenCalledTimes(1);
      expect(connector.execute).toHaveBeenCalledWith('{"command":"INFO"}');
    });

    it("connects a unit that does not answer, naming no serial", async () => {
      connectAmbit(() => Promise.resolve({ success: false, error: new Error("Command timeout") }));
      const { result } = renderHook(() => useIotConnections("ambit", { asksSerial: true }));

      await act(() => result.current.connect("serial"));

      expect(result.current.connections).toHaveLength(1);
      expect(result.current.connections[0].identity.deviceId).toBeUndefined();
    });

    it("connects nothing when the unit was pulled while it was asked", async () => {
      const { connector, isConnected } = connectAmbit(() => {
        isConnected.mockReturnValue(false);
        return Promise.reject(new Error("Driver not initialized"));
      });
      const { result } = renderHook(() => useIotConnections("ambit", { asksSerial: true }));

      await act(() => result.current.connect("serial"));

      expect(result.current.connections).toEqual([]);
      expect(result.current.isConnecting).toBe(false);
      expect(connector.destroy).toHaveBeenCalled();
    });

    it("asks nothing for any other caller", async () => {
      const { connector } = connectAmbit(() =>
        Promise.resolve({ success: true, data: INFO_REPLY }),
      );
      const { result } = renderHook(() => useIotConnections("ambit"));

      await act(() => result.current.connect("serial"));

      expect(connector.execute).not.toHaveBeenCalled();
    });
  });

  it("keeps numbering unique after disconnects", async () => {
    identifyAs("multispeq");
    identifyAs("multispeq");

    const { result } = renderHook(() => useIotConnections("multispeq"));
    await act(() => result.current.connect("mock"));
    await act(() => result.current.disconnectAll());
    await act(() => result.current.connect("mock"));

    expect(result.current.connections.map((c) => c.label)).toEqual(["Device #2"]);
  });
});
