import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { INITIAL_SESSION } from "~/features/calibration/domain/calibration-session";
import type { CaptureOutcome } from "~/features/calibration/hooks/use-calibration-capture";
import type { CalibrationRunTarget } from "~/features/calibration/hooks/use-calibration-run";
import { useCalibrationSessionStore } from "~/features/calibration/stores/use-calibration-session-store";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import type {
  CalibrationDefinitionVersion,
  CalibrationRun,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationRunBody } from "./calibration-run-body";

const mocks = vi.hoisted(() => ({
  active: vi.fn<() => Promise<unknown>>(),
  createRun: vi.fn<() => Promise<unknown>>(),
  capture: vi.fn<() => Promise<CaptureOutcome>>(),
}));

function mutation(call: () => Promise<unknown>) {
  return {
    mutationOptions: (options: Record<string, unknown>) => ({ mutationFn: call, ...options }),
  };
}

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      key: () => ["iot"],
      getActiveDeviceCalibration: {
        queryOptions: ({ input, ...options }: { input: unknown } & Record<string, unknown>) => ({
          ...options,
          queryKey: ["iot", "active", input],
          queryFn: () => mocks.active(),
        }),
      },
      createCalibrationRun: mutation(() => mocks.createRun()),
      approveCalibrationRun: mutation(() => Promise.resolve()),
      rejectCalibrationRun: mutation(() => Promise.resolve()),
      reportDeviceCalibrationWrite: mutation(() => Promise.resolve()),
    },
  },
}));
vi.mock("~/features/calibration/hooks/use-calibration-capture", () => ({
  useCalibrationCapture: () => ({
    capture: mocks.capture,
    events: [],
    operator: { pending: null },
  }),
}));
vi.mock("~/features/calibration/hooks/use-calibration-back-handler", () => ({
  useCalibrationBackHandler: () => undefined,
}));
vi.mock("~/features/connection/services/device-connection-manager/device-queries", () => ({
  getConnectedDevices: () => Promise.resolve([]),
}));
vi.mock("~/features/connection/stores/use-device-sheet-store", () => ({
  useDeviceSheetStore: () => vi.fn(),
}));
vi.mock("expo-localization", () => ({ useLocales: () => [] }));
vi.mock("expo-keep-awake", () => ({ useKeepAwake: () => undefined }));
vi.mock("expo-router", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("~/shared/ui/hooks/use-is-online", () => ({ useIsOnline: () => ({ data: true }) }));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ brand: "#0a0", onSurface: "#000", inactive: "#999" }),
}));

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const OPERATOR_ID = "22222222-2222-4222-8222-222222222222";

const VERSION: CalibrationDefinitionVersion = {
  id: "66666666-6666-4666-8666-666666666666",
  definitionId: "55555555-5555-4555-8555-555555555555",
  version: 2,
  captureProcedure: {
    instruments: [{ role: "dut" }],
    steps: [{ kind: "operator", prompt: "Ready" }],
  },
  script: "",
  outputSchema: { blocks: {} },
  minFirmwareVersion: null,
  maxFirmwareVersion: null,
  createdBy: OPERATOR_ID,
  createdAt: "2026-12-01T00:00:00.000Z",
};

const RUN: CalibrationRun = {
  id: "44444444-4444-4444-8444-444444444444",
  definitionId: VERSION.definitionId,
  definitionVersion: VERSION.version,
  definitionVersionId: VERSION.id,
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
  finishedAt: "2026-12-01T00:00:00.000Z",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function targetAt(version: number): CalibrationRunTarget {
  return {
    device: { type: "usb", id: "usb-minipar", name: "MiniPAR" },
    executor: undefined,
    identity: undefined,
    sensor: {
      id: DEVICE_ID,
      thingName: "minipar_a4cf126b3e01",
      thingArn: null,
      serialNumber: "A4:CF:12:6B:3E:01",
      name: "Bench MiniPAR",
      deviceType: "minipar",
      status: "registered",
      certificateId: null,
      certificateArn: null,
      createdBy: OPERATOR_ID,
      organizationId: "33333333-3333-4333-8333-333333333333",
      visibility: "private",
      benchReferenceAt: null,
      benchReferenceBy: null,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
    family: "minipar",
    definitionId: VERSION.definitionId,
    version: { ...VERSION, version },
    reportedSerial: "A4:CF:12:6B:3E:01",
  };
}

function renderBody(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const bodyAt = (version: number) => (
    <QueryClientProvider client={client}>
      <CalibrationRunBody target={targetAt(version)} definitionName="MiniPAR PAR" />
    </QueryClientProvider>
  );
  const { rerender } = render(bodyAt(2));
  return { release: (version: number) => rerender(bodyAt(version)) };
}

beforeEach(() => {
  vi.clearAllMocks();
  useCalibrationSessionStore.setState(INITIAL_SESSION);
  mocks.capture.mockResolvedValue({ kind: "captured", payload: {}, skipped: [] });
  mocks.createRun.mockResolvedValue(RUN);
  mocks.active.mockResolvedValue({ deviceId: DEVICE_ID, blocks: {} });
});

const IN_FORCE = { par: { coefficients: { slope: 0.9 } } };

async function reviewed(client?: QueryClient) {
  renderBody(client);
  fireEvent.press(screen.getByText("run.start"));
  expect(await screen.findByText("review.title")).toBeTruthy();
}

describe("CalibrationRunBody", () => {
  it("says nothing was in force once the sensor's calibration was read and there is none", async () => {
    mocks.active.mockResolvedValue(null);
    await reviewed();

    expect(await screen.findByText("review.nothingInForce")).toBeTruthy();
  });

  it("sets the fit beside what is in force once that was read", async () => {
    mocks.active.mockResolvedValue({ deviceId: DEVICE_ID, blocks: IN_FORCE });
    await reviewed();

    expect(await screen.findByText('review.inForce {"value":"0.9"}')).toBeTruthy();
  });

  it.each([
    ["is still being read", () => new Promise(() => undefined)],
    ["could not be read", () => Promise.reject(new Error("down"))],
  ])("claims nothing about what is in force while that %s", async (_case, read) => {
    mocks.active.mockImplementation(read);
    await reviewed();

    expect(screen.getByText("0.96")).toBeTruthy();
    expect(screen.queryByText(/^review\.(inForce|nothingInForce)/)).toBeNull();
  });

  it("does not take an answer from before this run for what is in force now", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { ...queryDefaultOptions.queries, retry: false } },
    });
    client.setQueryData(["iot", "active", { deviceId: DEVICE_ID }], null);
    let answer: (value: unknown) => void = () => undefined;
    mocks.active.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    await reviewed(client);
    expect(screen.queryByText("review.nothingInForce")).toBeNull();

    answer({ deviceId: DEVICE_ID, blocks: IN_FORCE });

    expect(await screen.findByText('review.inForce {"value":"0.9"}')).toBeTruthy();
  });

  it("names the version the operator started with, whatever is released during the run", async () => {
    const { release } = renderBody();
    fireEvent.press(screen.getByText("run.start"));
    expect(await screen.findByText("review.title")).toBeTruthy();

    release(3);

    expect(screen.getByText('run.heading {"definition":"MiniPAR PAR","version":2}')).toBeTruthy();
  });
});
