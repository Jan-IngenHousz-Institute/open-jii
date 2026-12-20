import { act, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi, beforeEach } from "vitest";

import type { SerialPortSettings } from "@repo/iot";
import { WebSerialAdapter } from "@repo/iot/transport/web";

import { createDriver, openSerialPort, useIotCommunication } from "./useIotCommunication";

// Mock the IoT package
vi.mock("@repo/iot", () => ({
  identifyDevice: vi.fn(() =>
    Promise.resolve({
      info: { family: "multispeq", firmwareVersion: "3.211", raw: { device_version: 2 } },
      connector: { destroy: vi.fn().mockResolvedValue(undefined) },
    }),
  ),
  MultispeqDriver: vi.fn(function () {
    return {
      initialize: vi.fn(),
      execute: vi.fn().mockResolvedValue({ success: true, data: { test: "data" } }),
      getDeviceInfo: vi.fn().mockResolvedValue({
        device_name: "Test Device",
        device_version: "1.0.0",
        device_battery: 85,
      }),
      destroy: vi.fn().mockResolvedValue(undefined),
    };
  }),
  GenericDeviceDriver: vi.fn(function () {
    return {
      initialize: vi.fn(),
      execute: vi.fn().mockResolvedValue({ success: true, data: { test: "data" } }),
      getDeviceInfo: vi.fn().mockResolvedValue({
        device_name: "Generic Device",
        device_version: "1.0.0",
      }),
      destroy: vi.fn().mockResolvedValue(undefined),
    };
  }),
  AmbitDriver: vi.fn(function () {
    return {
      family: "ambit",
      initialize: vi.fn(),
      destroy: vi.fn().mockResolvedValue(undefined),
    };
  }),
  MiniParDriver: vi.fn(function () {
    return { family: "minipar" };
  }),
  GENERIC_BLE_UUIDS: {
    SERVICE: "generic-service",
    WRITE: "generic-write",
    NOTIFY: "generic-notify",
  },
  GENERIC_SERIAL_DEFAULTS: {
    baudRate: 115200,
  },
  MULTISPEQ_SERIAL_DEFAULTS: {
    baudRate: 115200,
  },
  // Mirrors the real registry: BLE is generic-only, serial is universal.
  isTransportSupported: vi.fn((deviceType: string, transport: string) => {
    if (transport === "bluetooth") return deviceType === "generic";
    return true;
  }),
}));

// Mock device-type-mapping (web-layer mapping from SensorFamily to DeviceType)
vi.mock("../device-type-mapping", () => ({
  sensorFamilyToDeviceType: (family: string) => family,
}));

// Mock transport adapters
vi.mock("@repo/iot/transport/web", () => ({
  WebBluetoothAdapter: {
    requestAndConnect: vi.fn().mockResolvedValue({
      isConnected: vi.fn().mockReturnValue(true),
      send: vi.fn(),
      onDataReceived: vi.fn(),
      onStatusChanged: vi.fn(),
      disconnect: vi.fn().mockResolvedValue(undefined),
    }),
  },
  WebSerialAdapter: {
    requestAndConnect: vi.fn().mockResolvedValue({
      isConnected: vi.fn().mockReturnValue(true),
      send: vi.fn(),
      onDataReceived: vi.fn(),
      onStatusChanged: vi.fn(),
      disconnect: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));

describe("useIotCommunication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("createDriver", () => {
    it("constructs the dedicated Ambit and MiniPAR drivers", () => {
      expect(createDriver("ambit")).toMatchObject({ family: "ambit" });
      expect(createDriver("minipar")).toMatchObject({ family: "minipar" });
    });
  });

  // A port nothing is known about is probed at the generic defaults; a declared role brings its own.
  describe("openSerialPort", () => {
    it("opens a bench port at the generic serial defaults", async () => {
      await openSerialPort();

      expect(WebSerialAdapter.requestAndConnect).toHaveBeenCalledWith({ baudRate: 115200 });
    });

    it("opens a bench port at the settings it is given", async () => {
      const settings: SerialPortSettings = {
        baudRate: 9600,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
      };

      await openSerialPort(settings);

      expect(WebSerialAdapter.requestAndConnect).toHaveBeenCalledWith(settings);
    });
  });

  describe("initial state", () => {
    it("starts disconnected", () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "bluetooth"));

      expect(result.current.isConnected).toBe(false);
      expect(result.current.isConnecting).toBe(false);
      expect(result.current.error).toBe(null);
      expect(result.current.deviceInfo).toBe(null);
    });
  });

  describe("connection types", () => {
    it("initializes with bluetooth connection type", () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "bluetooth"));
      expect(result.current.isConnected).toBe(false);
    });

    it("initializes with serial connection type", () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "serial"));
      expect(result.current.isConnected).toBe(false);
    });
  });

  describe("sensor families", () => {
    it("supports multispeq sensor family", () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "bluetooth"));
      expect(result.current).toBeDefined();
    });

    it("supports ambyte sensor family", () => {
      const { result } = renderHook(() => useIotCommunication("ambyte", "serial"));
      expect(result.current).toBeDefined();
    });
  });

  describe("connect function", () => {
    it("provides connect function", () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "bluetooth"));
      expect(typeof result.current.connect).toBe("function");
    });

    it("errors when connecting multispeq via bluetooth (BLE not supported)", async () => {
      // The hook logs the thrown connection error via console.error; expected here.
      vi.spyOn(console, "error").mockImplementation(() => {
        // no-op
      });

      const { result } = renderHook(() => useIotCommunication("multispeq", "bluetooth"));

      void result.current.connect();

      await waitFor(() => {
        expect(result.current.isConnected).toBe(false);
        expect(result.current.error).toMatch(/^MultispeQ does not support bluetooth transport/);
      });
    });

    it("successfully connects via serial with multispeq (retains identity)", async () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "serial"));

      void result.current.connect();

      await waitFor(() => {
        expect(result.current.isConnected).toBe(true);
        expect(result.current.identity?.firmwareVersion).toBe("3.211");
        expect(result.current.driver).not.toBeNull();
      });
    });

    it("keeps the active driver when connect is repeated", async () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "serial"));
      await act(() => result.current.connect());
      const driver = result.current.driver;
      expect(driver).not.toBeNull();
      await act(() => result.current.connect());
      expect(result.current.driver).toBe(driver);
      await act(() => result.current.disconnect());
      expect(driver?.destroy).toHaveBeenCalledOnce();
    });

    it("errors when connecting ambyte via bluetooth (edge devices are serial-only)", async () => {
      // The hook logs the thrown connection error via console.error; expected here.
      vi.spyOn(console, "error").mockImplementation(() => {
        // no-op
      });

      const { result } = renderHook(() => useIotCommunication("ambyte", "bluetooth"));

      void result.current.connect();

      await waitFor(() => {
        expect(result.current.isConnected).toBe(false);
        expect(result.current.error).toMatch(/^Ambyte does not support bluetooth transport/);
      });
    });

    it("successfully connects with ambyte sensor family via serial", async () => {
      const { result } = renderHook(() => useIotCommunication("ambyte", "serial"));

      void result.current.connect();

      await waitFor(() => {
        expect(result.current.isConnected).toBe(true);
        expect(result.current.driver).not.toBeNull();
      });
    });
  });

  describe("disconnect function", () => {
    it("provides disconnect function", () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "bluetooth"));
      expect(typeof result.current.disconnect).toBe("function");
    });
  });

  describe("error handling", () => {
    it("starts with no error", () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "bluetooth"));
      expect(result.current.error).toBe(null);
    });

    it("clears state when driver is null", () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "bluetooth"));
      expect(result.current.driver).toBe(null);
      expect(result.current.deviceInfo).toBe(null);
    });
  });

  describe("disconnect function", () => {
    it("disconnects successfully", async () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "serial"));

      void result.current.connect();

      await waitFor(() => {
        expect(result.current.isConnected).toBe(true);
      });

      await result.current.disconnect();

      await waitFor(() => {
        expect(result.current.isConnected).toBe(false);
        expect(result.current.deviceInfo).toBe(null);
        expect(result.current.error).toBe(null);
      });
    });

    it("disconnects when driver is null", async () => {
      const { result } = renderHook(() => useIotCommunication("multispeq", "bluetooth"));

      await result.current.disconnect();

      expect(result.current.isConnected).toBe(false);
    });
  });

  describe("device disconnect", () => {
    it("resets state when device disconnects via transport status change", async () => {
      // The hook logs the disconnect via console.debug; expected here.
      vi.spyOn(console, "debug").mockImplementation(() => {
        // no-op
      });

      // Capture the onStatusChanged callback so we can trigger it
      let statusCallback: ((connected: boolean, error?: Error) => void) | undefined;
      const { WebSerialAdapter } = await import("@repo/iot/transport/web");

      vi.mocked(WebSerialAdapter.requestAndConnect).mockResolvedValue({
        isConnected: vi.fn().mockReturnValue(true),
        send: vi.fn(),
        onDataReceived: vi.fn(),
        onStatusChanged: vi.fn((cb: (connected: boolean, error?: Error) => void) => {
          statusCallback = cb;
        }),
        disconnect: vi.fn().mockResolvedValue(undefined),
      } as unknown as InstanceType<typeof WebSerialAdapter>);

      const { result } = renderHook(() => useIotCommunication("multispeq", "serial"));

      void result.current.connect();

      await waitFor(() => {
        expect(result.current.isConnected).toBe(true);
      });

      // Simulate device disconnect
      statusCallback?.(false, new Error("Device removed"));

      await waitFor(() => {
        expect(result.current.isConnected).toBe(false);
        expect(result.current.driver).toBe(null);
        expect(result.current.error).toBe("Device removed");
      });
    });
  });

  it("discards a late connection after a disconnect", async () => {
    const { result } = renderHook(() => useIotCommunication("multispeq", "serial"));
    await act(async () => {
      const opening = result.current.connect();
      await result.current.disconnect();
      await opening;
    });
    expect(result.current.isConnected).toBe(false);
    expect(result.current.identity).toBeUndefined();
    expect(result.current.driver).toBeNull();
  });
  describe("cleanup", () => {
    it("cleans up when not connected", () => {
      const { result, unmount } = renderHook(() => useIotCommunication("multispeq", "bluetooth"));

      expect(result.current.isConnected).toBe(false);
      unmount();
    });
  });
});
