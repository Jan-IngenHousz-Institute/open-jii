import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { View } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Device } from "~/shared/types/device";

import type { LookupIotDeviceQuery } from "@repo/api/domains/iot/iot.schema";
import type { DeviceIdentity } from "@repo/iot";

import { DeviceSheet } from "./device-sheet";

const mocks = vi.hoisted(() => {
  const connected: Device[] = [];
  const executors = new Map<string, { identity: DeviceIdentity }>();
  return {
    refreshDevices: vi.fn<() => Promise<void>>(),
    hasBluetoothPermission: vi.fn<() => Promise<boolean>>(),
    lookup: vi.fn<(input: LookupIotDeviceQuery) => Promise<unknown>>(),
    connected,
    executors,
  };
});

vi.mock("@gorhom/bottom-sheet", () => ({
  BottomSheetModal: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
  BottomSheetView: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
}));
vi.mock("react-native-gesture-handler", () => ({
  ScrollView: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("~/shared/ui/hooks/use-theme", () => ({
  useTheme: () => ({ colors: { inactive: "#999", card: "#fff", onSurface: "#000" } }),
}));
vi.mock("~/shared/ui/hooks/use-bottom-sheet-controller", () => ({
  useBottomSheetController: () => ({ sheetRef: { current: null }, renderBackdrop: () => null }),
}));
vi.mock("~/features/connection/stores/use-device-sheet-store", () => {
  const state = { isOpen: true, close: () => undefined };
  return { useDeviceSheetStore: (select: (s: typeof state) => unknown) => select(state) };
});
vi.mock("~/features/connection/stores/use-scanner-command-executor-store", () => {
  const state = { executors: mocks.executors };
  return {
    useScannerCommandExecutorStore: (select: (s: typeof state) => unknown) => select(state),
  };
});
vi.mock("~/features/connection/services/device-connection-manager/device-connection", () => ({
  connectedAddress: () => undefined,
}));
vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      lookupIotDevice: {
        queryOptions: ({ input, ...options }: { input: LookupIotDeviceQuery }) => ({
          ...options,
          queryKey: ["lookupIotDevice", input],
          queryFn: () => mocks.lookup(input),
        }),
      },
    },
  },
}));
vi.mock("~/shared/ui/hooks/use-is-online", () => ({
  useIsOnline: () => ({ data: true }),
}));
vi.mock("./register-sensor-sheet", () => ({ RegisterSensorSheet: () => null }));
vi.mock("./sensor-calibration-action", () => ({ SensorCalibrationAction: () => null }));
vi.mock("~/features/connection/hooks/use-device-connection-store", () => {
  const state = { lastConnectedDevice: undefined };
  return { useDeviceConnectionStore: (select: (s: typeof state) => unknown) => select(state) };
});
vi.mock("~/features/connection/hooks/use-battery-level", () => ({
  useBatteryLevel: () => undefined,
}));
vi.mock("~/features/connection/hooks/use-device-sheet-actions", () => ({
  useDeviceSheetActions: () => ({
    handleConnect: () => Promise.resolve(),
    handleDisconnect: () => Promise.resolve(),
    connectingDeviceId: undefined,
  }),
}));
vi.mock("~/features/connection/hooks/use-device-connection", () => ({
  useConnectedDevices: () => ({ data: mocks.connected }),
  useAllDevices: () => ({ data: [], refetch: mocks.refreshDevices, isFetching: false }),
}));
vi.mock("~/features/connection/services/request-bluetooth-permissions", () => ({
  hasBluetoothPermission: () => mocks.hasBluetoothPermission(),
  requestBluetoothPermission: () => Promise.resolve(false),
}));

function renderSheet() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DeviceSheet />
    </QueryClientProvider>,
  );
}

describe("DeviceSheet Bluetooth permission", () => {
  beforeEach(() => {
    mocks.refreshDevices.mockReset().mockResolvedValue(undefined);
    mocks.hasBluetoothPermission.mockReset();
  });

  it("does not scan or ask for Bluetooth while the permission check is pending", () => {
    mocks.hasBluetoothPermission.mockReturnValue(new Promise<boolean>(() => undefined));

    renderSheet();

    expect(mocks.refreshDevices).not.toHaveBeenCalled();
    expect(screen.queryByText("deviceSheet.allowBluetooth")).toBeNull();
  });

  it("asks for Bluetooth and lists USB devices when the permission is denied", async () => {
    mocks.hasBluetoothPermission.mockResolvedValue(false);

    renderSheet();

    expect(await screen.findAllByText("deviceSheet.allowBluetooth")).not.toHaveLength(0);
    expect(mocks.refreshDevices).toHaveBeenCalledTimes(1);
  });

  it("scans without the permission prompt once Bluetooth is allowed", async () => {
    mocks.hasBluetoothPermission.mockResolvedValue(true);

    renderSheet();

    await waitFor(() => expect(mocks.refreshDevices).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("deviceSheet.allowBluetooth")).toBeNull();
  });
});

describe("DeviceSheet sensors on a USB hub", () => {
  const units = [
    { mac: "A4:CF:12:6B:3E:01", isRegistered: false },
    { mac: "A4:CF:12:6B:3E:02", isRegistered: false },
    { mac: "A4:CF:12:6B:3E:03", isRegistered: true },
  ];

  beforeEach(() => {
    mocks.hasBluetoothPermission.mockResolvedValue(true);
    mocks.refreshDevices.mockReset().mockResolvedValue(undefined);
    mocks.connected.splice(0);
    mocks.executors.clear();
    units.forEach(({ mac }, index) => {
      const device: Device = { type: "usb", id: `usb-${index}`, name: "303a:1001" };
      mocks.connected.push(device);
      mocks.executors.set(device.id, { identity: { family: "minipar", deviceId: mac, raw: {} } });
    });
    mocks.lookup.mockImplementation((input) => {
      const unit = units.find(({ mac }) => mac === input.serialNumber);
      return Promise.resolve({ device: unit?.isRegistered ? { id: input.serialNumber } : null });
    });
  });

  it("gives each unregistered sensor its own Register and a registered one none", async () => {
    renderSheet();

    await waitFor(() => expect(screen.getAllByText("registerSensor.register")).toHaveLength(2));
    expect(screen.getAllByText("registerSensor.notRegistered")).toHaveLength(2);
    expect(mocks.lookup).toHaveBeenCalledTimes(3);
  });
});
