import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react-native";
import React, { useEffect } from "react";
import { Text, View } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalibrationRunTarget } from "~/features/calibration/hooks/use-calibration-run";
import { deferred } from "~/shared/testing/deferred";
import type { Device } from "~/shared/types/device";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import type { DeviceIdentity } from "@repo/iot";

import { CalibrationRunSetup } from "./calibration-run-setup";

const mocks = vi.hoisted(() => ({
  sensor: vi.fn<() => Promise<unknown>>(),
  definition: vi.fn<() => Promise<unknown>>(),
  version: vi.fn<() => Promise<unknown>>(),
  mounts: { current: 0 },
  executors: { current: new Map<string, unknown>() },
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
  useThemeColors: () => ({ primary: "#0a0", foreground: "#000" }),
}));
vi.mock("~/features/connection/hooks/use-sensor-registration", () => ({
  useSensorRegistration: () => ({ registration: { kind: "unknown" } }),
}));
vi.mock("~/features/connection/services/device-connection-manager/device-connection", () => ({
  connectedAddress: () => undefined,
}));
vi.mock("~/features/connection/stores/use-scanner-command-executor-store", () => {
  return {
    useScannerCommandExecutorStore: (select: (s: { executors: unknown }) => unknown) =>
      select({ executors: mocks.executors.current }),
  };
});
// Stands in for the review, the confirmation and the end with its retry, which all live inside the
// body: a remount resets its session, so counting mounts is what shows they survive.
vi.mock("./calibration-run-body", () => ({
  CalibrationRunBody: ({ target }: { target: CalibrationRunTarget }) => {
    useEffect(() => {
      mocks.mounts.current += 1;
    }, []);
    return (
      <View>
        <Text>run body</Text>
        <Text>{`version ${target.version.version}`}</Text>
        <Text>{target.executor === undefined ? "no sensor" : `sensor on ${target.device.id}`}</Text>
      </View>
    );
  },
}));

const USB_MINIPAR: Device = { type: "usb", id: "usb-minipar", name: "MiniPAR" };
const IDENTITY: DeviceIdentity = { family: "minipar", deviceId: "A4:CF:12:6B:3E:01", raw: {} };

function connect(id: string, deviceId: string) {
  mocks.executors.current = new Map([
    [id, { device: { ...USB_MINIPAR, id }, identity: { ...IDENTITY, deviceId }, executor: {} }],
  ]);
}

function renderSetup(client: QueryClient) {
  render(
    <QueryClientProvider client={client}>
      <CalibrationRunSetup
        device={USB_MINIPAR}
        identity={IDENTITY}
        deviceId="device-1"
        definitionId="definition-1"
      />
    </QueryClientProvider>,
  );
}

/** Lets the query cache hand on what has settled, and drop what nobody reads any more. */
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mounts.current = 0;
  mocks.executors.current = new Map();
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
    await settle();

    const asked = { definitionId: "definition-1", firmwareUnreported: "true" };
    expect(client.getQueryState(["version", asked])?.status).toBe("error");
    expect(screen.getByText("run body")).toBeTruthy();
    expect(screen.queryByText("run.loadFailed")).toBeNull();
    expect(mocks.mounts.current).toBe(1);
  });

  it("goes on over the port the same sensor came back on, and never over another sensor's", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    connect("usb-replugged", "A4:CF:12:6B:3E:01");
    renderSetup(client);
    expect(await screen.findByText("sensor on usb-replugged")).toBeTruthy();
    screen.unmount();

    connect("usb-minipar", "A4:CF:12:6B:3E:99");
    renderSetup(client);
    expect(await screen.findByText("no sensor")).toBeTruthy();
  });

  it("asks for the version once each time it opens, and never starts from an earlier run's", async () => {
    const client = new QueryClient({ defaultOptions: queryDefaultOptions });
    renderSetup(client);
    expect(await screen.findByText("version 1")).toBeTruthy();
    await settle();
    expect(mocks.version).toHaveBeenCalledTimes(1);
    expect(mocks.mounts.current).toBe(1);
    screen.unmount();
    await settle();

    const released = deferred<unknown>();
    mocks.version.mockReturnValue(released.promise);
    renderSetup(client);
    await settle();
    expect(screen.queryByText("run body")).toBeNull();

    released.resolve({ version: 2, captureProcedure: { instruments: [], steps: [] } });
    expect(await screen.findByText("version 2")).toBeTruthy();
  });

  it("says the calibration could not be loaded when it never answered", async () => {
    mocks.version.mockRejectedValue(new Error("502"));
    renderSetup(new QueryClient({ defaultOptions: { queries: { retry: false } } }));

    expect(await screen.findByText("run.loadFailed")).toBeTruthy();
  });
});
