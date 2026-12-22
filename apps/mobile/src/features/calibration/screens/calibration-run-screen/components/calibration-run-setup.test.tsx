import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react-native";
import React, { useEffect } from "react";
import { Text, View } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Device } from "~/shared/types/device";

import { CalibrationRunSetup } from "./calibration-run-setup";

const mocks = vi.hoisted(() => ({
  sensor: vi.fn<() => Promise<unknown>>(),
  definition: vi.fn<() => Promise<unknown>>(),
  version: vi.fn<() => Promise<unknown>>(),
  mounts: { current: 0 },
}));

function query(name: string, call: () => Promise<unknown>) {
  return {
    queryOptions: ({ input, ...options }: { input: unknown } & Record<string, unknown>) => ({
      ...options,
      queryKey: [name, input],
      queryFn: call,
    }),
  };
}

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      getIotDevice: query("getIotDevice", () => mocks.sensor()),
      getCalibrationDefinition: query("getCalibrationDefinition", () => mocks.definition()),
      getCalibrationVersionForFirmware: query("version", () => mocks.version()),
    },
  },
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ brand: "#0a0", onSurface: "#000" }),
}));
vi.mock("~/features/connection/hooks/use-sensor-registration", () => ({
  useSensorRegistration: () => ({ kind: "unknown" }),
}));
vi.mock("~/features/connection/services/device-connection-manager/device-connection", () => ({
  connectedAddress: () => undefined,
}));
vi.mock("~/features/connection/stores/use-scanner-command-executor-store", () => {
  const state = { executors: new Map() };
  return {
    useScannerCommandExecutorStore: (select: (s: typeof state) => unknown) => select(state),
  };
});
// Stands in for the review, the confirmation and the end with its retry, which all live inside the
// body: a remount resets its session, so counting mounts is what shows they survive.
vi.mock("./calibration-run-body", () => ({
  CalibrationRunBody: () => {
    useEffect(() => {
      mocks.mounts.current += 1;
    }, []);
    return (
      <View>
        <Text>run body</Text>
      </View>
    );
  },
}));

const USB_MINIPAR: Device = { type: "usb", id: "usb-minipar", name: "MiniPAR" };

function renderSetup(client: QueryClient) {
  render(
    <QueryClientProvider client={client}>
      <CalibrationRunSetup
        device={USB_MINIPAR}
        identity={{ family: "minipar", deviceId: "A4:CF:12:6B:3E:01", raw: {} }}
        deviceId="device-1"
        definitionId="definition-1"
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mounts.current = 0;
  mocks.sensor.mockResolvedValue({ id: "device-1", name: "Bench MiniPAR" });
  mocks.definition.mockResolvedValue({ id: "definition-1", name: "MiniPAR PAR" });
  mocks.version.mockResolvedValue({ version: 1, captureProcedure: { instruments: [], steps: [] } });
});

describe("CalibrationRunSetup", () => {
  it("keeps a run in progress mounted when a refetch fails after the first answer", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderSetup(client);
    expect(await screen.findByText("run body")).toBeTruthy();

    mocks.version.mockRejectedValue(new Error("502"));
    mocks.sensor.mockRejectedValue(new Error("502"));
    await act(() => client.invalidateQueries());
    // Lets the query cache hand the failed refetch to the screen before it is read.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(client.getQueryState(["version", { definitionId: "definition-1" }])?.status).toBe(
      "error",
    );
    expect(screen.getByText("run body")).toBeTruthy();
    expect(screen.queryByText("run.loadFailed")).toBeNull();
    expect(mocks.mounts.current).toBe(1);
  });

  it("says the calibration could not be loaded when it never answered", async () => {
    mocks.version.mockRejectedValue(new Error("502"));
    renderSetup(new QueryClient({ defaultOptions: { queries: { retry: false } } }));

    expect(await screen.findByText("run.loadFailed")).toBeTruthy();
  });
});
