import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import type {
  ActiveDeviceCalibration,
  CalibrationRun,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { SensorCalibrationHistoryScreen } from "./sensor-calibration-history-screen";

const mocks = vi.hoisted(() => ({
  sensor: vi.fn<() => Promise<unknown>>(),
  active: vi.fn<() => Promise<unknown>>(),
  runs: vi.fn<() => Promise<unknown>>(),
  definitions: vi.fn<() => Promise<unknown>>(),
  push: vi.fn(),
  setOptions: vi.fn(),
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
      getIotDevice: query("sensor", () => mocks.sensor()),
      getActiveDeviceCalibration: query("active", () => mocks.active()),
      listDeviceCalibrationRuns: query("runs", () => mocks.runs()),
      listCalibrationDefinitions: query("definitions", () => mocks.definitions()),
    },
  },
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ deviceId: "11111111-1111-4111-8111-111111111111" }),
  useNavigation: () => ({ setOptions: mocks.setOptions }),
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ primary: "#0a0", mutedForeground: "#999" }),
}));

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const DEFINITION_ID = "55555555-5555-4555-8555-555555555555";
const OPERATOR_ID = "22222222-2222-4222-8222-222222222222";

const COMPUTED: CalibrationRun = {
  id: "44444444-4444-4444-8444-444444444444",
  definitionId: DEFINITION_ID,
  definitionVersion: 2,
  definitionVersionId: "66666666-6666-4666-8666-666666666666",
  deviceId: DEVICE_ID,
  requestedBy: OPERATOR_ID,
  unitName: null,
  sittingId: null,
  inputSource: "bench_wizard",
  status: "computed",
  blocks: { par: { status: "computed", coefficients: { slope: 0.96 } } },
  skippedSeries: null,
  instruments: null,
  preInfo: null,
  postInfo: null,
  firmwareVersion: "1.4.0",
  errorMessage: null,
  reviewedBy: null,
  reviewedAt: null,
  finishedAt: "2026-12-01T12:00:00.000Z",
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-01T12:00:00.000Z",
};

const NEVER_CALIBRATED: ActiveDeviceCalibration = {
  deviceId: DEVICE_ID,
  blocks: {},
  benchFirmware: null,
};

function inForce(
  writtenToDeviceAt: string | null,
  writeResult = writtenToDeviceAt === null ? null : { verified: true },
): ActiveDeviceCalibration {
  return {
    deviceId: DEVICE_ID,
    blocks: {
      par: {
        coefficients: { slope: 0.96 },
        calibrationId: "77777777-7777-4777-8777-777777777777",
        runId: COMPUTED.id,
        validFrom: "2026-12-01T12:00:00.000Z",
        writtenToDeviceAt,
        writeResult,
        firmwareRange: null,
        onDevice: null,
      },
    },
    benchFirmware: null,
  };
}

function renderScreen(queries: Record<string, unknown> = { retry: false }) {
  const client = new QueryClient({ defaultOptions: { queries } });
  render(
    <QueryClientProvider client={client}>
      <SensorCalibrationHistoryScreen />
    </QueryClientProvider>,
  );
}

function renderHistory(runs: CalibrationRun[], active = NEVER_CALIBRATED) {
  mocks.runs.mockResolvedValue(runs);
  mocks.active.mockResolvedValue(active);
  renderScreen();
}

afterEach(() => {
  onlineManager.setOnline(true);
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sensor.mockResolvedValue({ id: DEVICE_ID, name: "Bench MiniPAR" });
  mocks.definitions.mockResolvedValue([{ id: DEFINITION_ID, name: "MiniPAR PAR calibration" }]);
});

describe("SensorCalibrationHistoryScreen", () => {
  it("says a sensor without runs was never calibrated, under the sensor's name", async () => {
    renderHistory([]);

    expect(await screen.findByText("history.noRuns")).toBeTruthy();
    expect(screen.getByText("history.neverCalibrated")).toBeTruthy();
    expect(mocks.setOptions).toHaveBeenLastCalledWith({ title: "Bench MiniPAR" });
  });

  it("lists a run awaiting review with nothing in force, and opens its report", async () => {
    renderHistory([COMPUTED]);

    fireEvent.press(await screen.findByText("MiniPAR PAR calibration"));

    expect(screen.getByText("history.status.computed")).toBeTruthy();
    expect(screen.getByText(/1 Dec 2026/)).toBeTruthy();
    expect(screen.getByText("history.neverCalibrated")).toBeTruthy();
    expect(mocks.push).toHaveBeenCalledWith({
      pathname: "/calibration/report/[runId]",
      params: { runId: COMPUTED.id },
    });
  });

  it("marks a draft's run as a test run, and no other", async () => {
    const testRun = {
      ...COMPUTED,
      id: "99999999-9999-4999-8999-999999999999",
      definitionVersion: null,
      definitionVersionId: null,
    };
    renderHistory([testRun, COMPUTED]);

    expect(await screen.findAllByText("history.status.computed")).toHaveLength(2);
    expect(screen.getAllByText("history.testRun")).toHaveLength(1);
  });

  it("shows the coefficients an approved run put on the sensor, and since when", async () => {
    renderHistory([{ ...COMPUTED, status: "approved" }], inForce("2026-12-02T12:00:00.000Z"));

    expect(await screen.findByText("history.status.approved")).toBeTruthy();
    expect(screen.getByText("slope")).toBeTruthy();
    expect(screen.getByText("0.96")).toBeTruthy();
    expect(screen.getByText(/history\.onSensor .*2 Dec 2026/)).toBeTruthy();
    expect(screen.queryByText("history.notOnSensor")).toBeNull();
  });

  it("says when the coefficients in force never reached the sensor", async () => {
    renderHistory([{ ...COMPUTED, status: "approved" }], inForce(null));

    expect(await screen.findByText("history.notOnSensor")).toBeTruthy();
    expect(screen.queryByText(/history\.onSensor/)).toBeNull();
  });

  it.each([
    { before: "nothing had verified before", writtenToDeviceAt: null },
    { before: "an earlier write had verified", writtenToDeviceAt: "2026-12-02T12:00:00.000Z" },
  ])("says the last write was not verified when $before", async ({ writtenToDeviceAt }) => {
    renderHistory(
      [{ ...COMPUTED, status: "approved" }],
      inForce(writtenToDeviceAt, { verified: false }),
    );

    expect(await screen.findByText("history.unconfirmed")).toBeTruthy();
    expect(screen.queryByText("history.notOnSensor")).toBeNull();
    expect(screen.queryByText(/history\.onSensor/)).toBeNull();
  });

  it("lists a rejected run, which puts nothing in force", async () => {
    renderHistory([{ ...COMPUTED, status: "rejected" }]);

    expect(await screen.findByText("history.status.rejected")).toBeTruthy();
    expect(screen.getByText("history.neverCalibrated")).toBeTruthy();
  });

  it("says there is no connection, never that the sensor was never calibrated", async () => {
    onlineManager.setOnline(false);
    for (const read of [mocks.sensor, mocks.active, mocks.runs]) {
      read.mockRejectedValue(new Error("down"));
    }
    renderScreen({ ...queryDefaultOptions.queries, retryDelay: 0 });

    expect(await screen.findByText("history.offline")).toBeTruthy();
    expect(screen.queryByText("history.noRuns")).toBeNull();
    expect(screen.queryByText("history.neverCalibrated")).toBeNull();
  });

  it("says the history could not be loaded, never that there are no runs", async () => {
    mocks.active.mockResolvedValue(NEVER_CALIBRATED);
    mocks.runs.mockRejectedValue(new Error("down"));
    renderScreen();

    expect(await screen.findByText("history.loadFailed")).toBeTruthy();
    expect(screen.queryByText("history.noRuns")).toBeNull();
    expect(screen.queryByText("history.neverCalibrated")).toBeNull();
  });

  it("asks again for the reads that failed", async () => {
    mocks.active.mockResolvedValue(NEVER_CALIBRATED);
    mocks.runs.mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
    renderScreen();

    fireEvent.press(await screen.findByText("retry"));

    expect(await screen.findByText("history.noRuns")).toBeTruthy();
    expect(mocks.active).toHaveBeenCalledTimes(1);
  });

  it("offers no retry offline, where the reads go out once the phone is back", async () => {
    onlineManager.setOnline(false);
    mocks.active.mockRejectedValue(new Error("down"));
    mocks.runs.mockRejectedValue(new Error("down"));
    renderScreen({ ...queryDefaultOptions.queries, retryDelay: 0 });

    expect(await screen.findByText("history.offline")).toBeTruthy();
    expect(screen.queryByText("retry")).toBeNull();
  });
});
