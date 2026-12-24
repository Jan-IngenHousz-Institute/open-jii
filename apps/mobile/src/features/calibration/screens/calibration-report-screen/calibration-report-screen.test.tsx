import { QueryClient, QueryClientProvider, onlineManager, skipToken } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import type {
  CalibrationRunDetail,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationReportScreen } from "./calibration-report-screen";

const mocks = vi.hoisted(() => ({
  run: vi.fn<() => Promise<unknown>>(),
  calibrations: vi.fn<() => Promise<unknown>>(),
  definition: vi.fn<() => Promise<unknown>>(),
}));

function query(name: string, call: () => Promise<unknown>) {
  return {
    queryOptions: ({ input, ...options }: { input: unknown } & Record<string, unknown>) => ({
      ...options,
      queryKey: [name, input === skipToken ? "skip" : input],
      queryFn: input === skipToken ? skipToken : call,
    }),
  };
}

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      getCalibrationRun: query("run", () => mocks.run()),
      listDeviceCalibrations: query("calibrations", () => mocks.calibrations()),
      getCalibrationDefinition: query("definition", () => mocks.definition()),
    },
  },
}));
vi.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ runId: "44444444-4444-4444-8444-444444444444" }),
  useNavigation: () => ({ setOptions: vi.fn() }),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ brand: "#0a0", inactive: "#999" }),
}));

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const DEFINITION_ID = "55555555-5555-4555-8555-555555555555";
const OPERATOR_ID = "22222222-2222-4222-8222-222222222222";

const COMPUTED: CalibrationRunDetail = {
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
  payload: { dark: [{ par_raw: 148.2 }], light: [{ par_raw: 610 }, { par_raw: 611 }] },
  params: null,
  requestedByName: "Bench operator",
  reviewedByName: null,
};

const WRITTEN: DeviceCalibration = {
  id: "77777777-7777-4777-8777-777777777777",
  deviceId: DEVICE_ID,
  runId: COMPUTED.id,
  blocks: { par: { coefficients: { slope: 0.96 } } },
  approvedBy: OPERATOR_ID,
  validFrom: "2026-12-01T12:00:00.000Z",
  supersededAt: null,
  blockSupersededAt: { par: null },
  writtenToDeviceAt: "2026-12-02T12:00:00.000Z",
  writtenSerial: "A4:CF:12:6B:3E:01",
  writeResults: { par: { verified: true } },
  writes: [
    {
      id: "88888888-8888-4888-8888-888888888888",
      reportedAt: "2026-12-02T12:00:00.000Z",
      reportedBy: OPERATOR_ID,
      reportedByName: "Bench operator",
      reportedSerial: "A4:CF:12:6B:3E:01",
      results: { par: { verified: true } },
      exchanges: null,
    },
  ],
  blockWrittenAt: { par: "2026-12-02T12:00:00.000Z" },
  verification: null,
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-02T12:00:00.000Z",
};

function renderScreen(queries: Record<string, unknown> = { retry: false }) {
  const client = new QueryClient({ defaultOptions: { queries } });
  render(
    <QueryClientProvider client={client}>
      <CalibrationReportScreen />
    </QueryClientProvider>,
  );
}

function renderReport(run: CalibrationRunDetail, calibrations: DeviceCalibration[] = []) {
  mocks.run.mockResolvedValue(run);
  mocks.calibrations.mockResolvedValue(calibrations);
  renderScreen();
}

afterEach(() => {
  onlineManager.setOnline(true);
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.definition.mockResolvedValue({ name: "MiniPAR PAR calibration" });
});

describe("CalibrationReportScreen", () => {
  it("shows what a run awaiting review ran on and fitted, with no reviewer and no write", async () => {
    renderReport(COMPUTED);

    expect(await screen.findByText("MiniPAR PAR calibration")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(screen.getByText("1.4.0")).toBeTruthy();
    expect(screen.getByText("Bench operator")).toBeTruthy();
    expect(screen.getByText('report.readings {"count":3,"series":2}')).toBeTruthy();
    expect(screen.getByText("0.96")).toBeTruthy();
    expect(screen.getByText("history.status.computed")).toBeTruthy();
    expect(screen.queryByText("review.nothingInForce")).toBeNull();
    expect(screen.queryByText("report.reviewedBy")).toBeNull();
    expect(screen.getByText("report.noWrites")).toBeTruthy();
  });

  it("names the reviewer of an approved run and the sensor each write was verified on", async () => {
    const approved: CalibrationRunDetail = {
      ...COMPUTED,
      status: "approved",
      reviewedByName: "Lab lead",
    };
    renderReport(approved, [WRITTEN]);

    expect(await screen.findByText("Lab lead")).toBeTruthy();
    expect(screen.getByText("history.status.approved")).toBeTruthy();
    expect(screen.getByText(/report\.writtenAt .*2 Dec 2026.*A4:CF:12:6B:3E:01/)).toBeTruthy();
    expect(screen.getByText('end.blockVerified {"block":"par"}')).toBeTruthy();
    expect(screen.queryByText("report.noWrites")).toBeNull();
  });

  it("says which block of a write could not be verified", async () => {
    const [write] = WRITTEN.writes;
    renderReport({ ...COMPUTED, status: "approved" }, [
      { ...WRITTEN, writes: [{ ...write, results: { par: { verified: false } } }] },
    ]);

    expect(await screen.findByText('end.blockNotVerified {"block":"par"}')).toBeTruthy();
    expect(screen.queryByText(/end\.blockVerified/)).toBeNull();
  });

  it("says a write carried over from before the log kept no serial and no time per block", async () => {
    const [write] = WRITTEN.writes;
    renderReport({ ...COMPUTED, status: "approved" }, [
      {
        ...WRITTEN,
        writtenSerial: null,
        writes: [{ ...write, reportedBy: null, reportedByName: null, reportedSerial: null }],
      },
    ]);

    expect(await screen.findByText(/report\.writtenAtNotKept .*2 Dec 2026/)).toBeTruthy();
    expect(screen.queryByText(/report\.unknown/)).toBeNull();
  });

  it("names the reviewer of a rejected run, and never another run's write", async () => {
    const rejected: CalibrationRunDetail = {
      ...COMPUTED,
      status: "rejected",
      reviewedByName: "Lab lead",
    };
    renderReport(rejected, [{ ...WRITTEN, runId: "99999999-9999-4999-8999-999999999999" }]);

    expect(await screen.findByText("Lab lead")).toBeTruthy();
    expect(screen.getByText("history.status.rejected")).toBeTruthy();
    expect(screen.getByText("report.noWrites")).toBeTruthy();
    expect(screen.queryByText(/report\.writtenAt/)).toBeNull();
  });

  it("says a run whose fit failed did so", async () => {
    renderReport({ ...COMPUTED, status: "compute_failed", blocks: null });

    expect(await screen.findByText("history.status.compute_failed")).toBeTruthy();
  });

  it("says there is no connection rather than wait for one behind a spinner", async () => {
    onlineManager.setOnline(false);
    mocks.run.mockRejectedValue(new Error("down"));
    renderScreen({ ...queryDefaultOptions.queries, retryDelay: 0 });

    expect(await screen.findByText("report.offline")).toBeTruthy();
  });

  it("says the run could not be loaded", async () => {
    mocks.run.mockRejectedValue(new Error("down"));
    renderScreen();

    expect(await screen.findByText("report.loadFailed")).toBeTruthy();
  });

  it("asks again for the read that failed, and only for that one", async () => {
    mocks.run.mockResolvedValue({ ...COMPUTED, status: "approved" });
    mocks.calibrations.mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
    renderScreen();

    fireEvent.press(await screen.findByText("retry"));

    expect(await screen.findByText("report.noWrites")).toBeTruthy();
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });

  it("never calls a run unwritten when its writes could not be read", async () => {
    mocks.run.mockResolvedValue({ ...COMPUTED, status: "approved" });
    mocks.calibrations.mockRejectedValue(new Error("down"));
    renderScreen();

    expect(await screen.findByText("report.loadFailed")).toBeTruthy();
    expect(screen.queryByText("report.noWrites")).toBeNull();
  });
});
