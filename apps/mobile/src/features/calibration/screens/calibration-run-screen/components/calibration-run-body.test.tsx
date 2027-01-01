import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CalibrationRunTarget } from "~/features/calibration/hooks/use-calibration-run";
import type { DeviceCommandExecutor } from "~/features/connection/services/device-command-executor";
import { deferred } from "~/shared/testing/deferred";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import type {
  CalibrationRun,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { AmbitDeviceState, CalibrationWriteOutcome, CommandResult } from "@repo/iot";
import { AmbitDriver } from "@repo/iot";

import { CalibrationRunBody } from "./calibration-run-body";

const mocks = vi.hoisted(() => ({
  back: vi.fn(),
  active: vi.fn<() => Promise<unknown>>(),
  createRun: vi.fn<() => Promise<unknown>>(),
  approveRun: vi.fn<() => Promise<unknown>>(),
  reportWrite: vi.fn<(body: Record<string, unknown>) => Promise<unknown>>(),
  writeBlocks: vi.fn<() => Promise<unknown>>(),
  showAlert: vi.fn<(title: string, message: string) => void>(),
}));

vi.mock("~/shared/api/orpc", () => {
  const mutation = (call: (body: never) => Promise<unknown>) => ({
    mutationOptions: (options: Record<string, unknown>) => ({ mutationFn: call, ...options }),
  });
  return {
    orpc: {
      iot: {
        key: () => ["iot"],
        createCalibrationRun: mutation(() => mocks.createRun()),
        approveCalibrationRun: mutation(() => mocks.approveRun()),
        rejectCalibrationRun: mutation(() => Promise.reject(new Error("unused"))),
        reportDeviceCalibrationWrite: mutation((body) => mocks.reportWrite(body)),
        getActiveDeviceCalibration: {
          queryOptions: ({ input, ...options }: { input: unknown } & Record<string, unknown>) => ({
            ...options,
            queryKey: ["iot", "active", input],
            queryFn: () => mocks.active(),
          }),
        },
        getRunDeviceCalibration: {
          queryOptions: ({ input, ...options }: { input: unknown } & Record<string, unknown>) => ({
            ...options,
            queryKey: ["iot", "calibration", input],
            queryFn: () => Promise.resolve(null),
          }),
        },
      },
    },
  };
});
vi.mock("~/features/connection/services/device-connection-manager/device-queries", () => ({
  getConnectedDevices: () => Promise.resolve([{ id: "usb-ambit" }]),
}));
vi.mock("~/features/connection/stores/use-device-sheet-store", () => ({
  useDeviceSheetStore: () => vi.fn(),
}));
vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  writeCalibrationBlocks: () => mocks.writeBlocks(),
}));
vi.mock("expo-router", () => ({
  useRouter: () => ({ back: mocks.back }),
  useFocusEffect: vi.fn(),
}));
vi.mock("expo-keep-awake", () => ({ useKeepAwake: vi.fn() }));
vi.mock("expo-localization", () => ({ useLocales: () => [{ decimalSeparator: "." }] }));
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
vi.mock("~/features/calibration/hooks/use-refusal-sentence", () => ({
  useRefusalSentence: () => (refusal: { kind: string }) => `refusal ${refusal.kind}`,
}));
vi.mock("~/shared/ui/AlertDialog", () => ({
  showAlert: (title: string, message: string) => mocks.showAlert(title, message),
}));
vi.mock("~/shared/ui/hooks/use-is-online", () => ({ useIsOnline: () => ({ data: true }) }));
vi.mock("~/shared/ui/hooks/use-theme-colors", () => ({
  useThemeColors: () => ({ primary: "#0a0", foreground: "#000", mutedForeground: "#999" }),
}));

const LIGHT = 'run.mayStillBeOn {"name":"Bench Ambit"}';
const execute = vi.fn<() => Promise<CommandResult>>();

const EXECUTOR: DeviceCommandExecutor = {
  execute: vi.fn(),
  cancel: vi.fn(),
  getIdentity: vi.fn(),
  readSerialOverInfo: vi.fn(),
  onProgress: vi.fn(),
  calibrationDriver: () =>
    Promise.resolve({
      family: "ambit",
      initialize: vi.fn(),
      execute: <T,>() =>
        execute().then((result): CommandResult<T> => ({ ...result, data: undefined })),
      destroy: vi.fn(),
    }),
  destroy: vi.fn(),
};

const TARGET: CalibrationRunTarget = {
  device: { type: "usb", id: "usb-ambit", name: "Ambit" },
  executor: EXECUTOR,
  identity: { family: "ambit", raw: {} },
  sensor: {
    id: "11111111-1111-4111-8111-111111111111",
    thingName: "ambit_a4cf126b3e01",
    thingArn: null,
    serialNumber: "A4:CF:12:6B:3E:01",
    name: "Bench Ambit",
    deviceType: "ambit",
    status: "registered",
    certificateId: null,
    certificateArn: null,
    createdBy: "22222222-2222-4222-8222-222222222222",
    organizationId: "33333333-3333-4333-8333-333333333333",
    visibility: "private",
    benchReferenceAt: null,
    benchReferenceBy: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
  family: "ambit",
  definitionId: "55555555-5555-4555-8555-555555555555",
  version: {
    id: "66666666-6666-4666-8666-666666666666",
    definitionId: "55555555-5555-4555-8555-555555555555",
    version: 1,
    captureProcedure: {
      instruments: [{ role: "dut" }],
      steps: [
        { kind: "set", instrument: "dut", set: "led_setting", value: 200 },
        { kind: "operator", prompt: "Hold the sensor to the target" },
      ],
    },
    script: "",
    outputSchema: { blocks: {} },
    minFirmwareVersion: null,
    maxFirmwareVersion: null,
    createdBy: "22222222-2222-4222-8222-222222222222",
    createdAt: "2026-12-01T00:00:00.000Z",
  },
  reportedSerial: "A4:CF:12:6B:3E:01",
};

/** Lights the sensor, then takes a reading the person is asked to keep. */
const PROMPTED_READING: CalibrationRunTarget["version"]["captureProcedure"] = {
  instruments: [{ role: "dut" }],
  steps: [
    { kind: "set", instrument: "dut", set: "led_setting", value: 200 },
    {
      kind: "read",
      series: "panel",
      prompt: "Hold the sensor to the target",
      read: [{ instrument: "dut", command: "get_par", as: "par_raw" }],
    },
  ],
};

const RUN: CalibrationRun = {
  id: "44444444-4444-4444-8444-444444444444",
  definitionId: TARGET.definitionId,
  definitionVersion: TARGET.version.version,
  definitionVersionId: TARGET.version.id,
  deviceId: TARGET.sensor.id,
  requestedBy: TARGET.sensor.createdBy,
  unitName: null,
  sittingId: null,
  inputSource: "bench_wizard",
  status: "computed",
  blocks: { par: { status: "computed", coefficients: { slope: 0.96, intercept: -1.08 } } },
  skippedSeries: null,
  instruments: null,
  preInfo: null,
  postInfo: null,
  firmwareVersion: null,
  errorMessage: null,
  reviewedBy: null,
  reviewedAt: null,
  finishedAt: "2026-12-01T00:00:00.000Z",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const CALIBRATION: DeviceCalibration = {
  id: "77777777-7777-4777-8777-777777777777",
  deviceId: TARGET.sensor.id,
  runId: RUN.id,
  blocks: { par: { coefficients: { slope: 0.96, intercept: -1.08 } } },
  approvedBy: TARGET.sensor.createdBy,
  validFrom: "2026-12-01T00:00:00.000Z",
  supersededAt: null,
  blockSupersededAt: { par: null },
  writtenToDeviceAt: null,
  writtenSerial: null,
  writeResults: null,
  writes: [],
  blockWrittenAt: { par: null },
  verification: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function openRun(
  target = TARGET,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return render(<CalibrationRunBody target={target} definitionName="Ambit LED" />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

async function startLit(target = TARGET) {
  const view = openRun(target);
  fireEvent.press(screen.getByText("run.start"));
  await screen.findByText("Hold the sensor to the target");
  return view;
}

/** Lets everything that is already settled reach the run. */
async function settle() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}

beforeEach(() => {
  vi.clearAllMocks();
  execute.mockResolvedValue({ success: true });
  mocks.createRun.mockRejectedValue(new TypeError("Network request failed"));
  mocks.approveRun.mockResolvedValue(CALIBRATION);
  mocks.reportWrite.mockResolvedValue(CALIBRATION);
  mocks.active.mockResolvedValue(null);
});

describe("CalibrationRunBody", () => {
  it("names a light that could not be switched off where a stopped run ends", async () => {
    await startLit();
    expect(screen.queryByText(LIGHT)).toBeNull();

    execute.mockResolvedValue({ success: false, error: new Error("No reply") });
    fireEvent.press(screen.getByText("run.stop"));

    expect(await screen.findByText("end.cancelled")).toBeTruthy();
    expect(screen.getByText(LIGHT)).toBeTruthy();
  });

  it("names it after a run that read everything too", async () => {
    await startLit();

    execute.mockResolvedValue({ success: false, error: new Error("No reply") });
    fireEvent.press(screen.getByText("prompt.continue"));

    expect(await screen.findByText("end.unsubmitted")).toBeTruthy();
    expect(screen.getByText(LIGHT)).toBeTruthy();
  });

  it("names nothing once the light is switched off", async () => {
    await startLit();

    fireEvent.press(screen.getByText("run.stop"));

    expect(await screen.findByText("end.cancelled")).toBeTruthy();
    expect(screen.queryByText(LIGHT)).toBeNull();
  });

  it("stays at the end of a run closed with its light left on, and closes from there", async () => {
    await startLit();

    execute.mockResolvedValue({ success: false, error: new Error("No reply") });
    fireEvent.press(screen.getByLabelText("run.close"));

    expect(await screen.findByText("end.cancelled")).toBeTruthy();
    expect(screen.getByText(LIGHT)).toBeTruthy();
    expect(mocks.back).not.toHaveBeenCalled();

    fireEvent.press(screen.getByLabelText("run.close"));
    await waitFor(() => expect(mocks.back).toHaveBeenCalledTimes(1));
  });

  it("names a light left on where the person is when the screen goes away by itself", async () => {
    const view = await startLit();

    execute.mockResolvedValue({ success: false, error: new Error("No reply") });
    view.unmount();

    await waitFor(() =>
      expect(mocks.showAlert).toHaveBeenCalledExactlyOnceWith("run.title", LIGHT),
    );
  });

  it("switches the light off, and says so if it cannot, when the screen goes away during a reading to keep", async () => {
    const reading = deferred<CommandResult>();
    const sent: string[] = [];
    const executor: DeviceCommandExecutor = {
      ...EXECUTOR,
      calibrationDriver: () =>
        Promise.resolve({
          family: "ambit",
          initialize: vi.fn(),
          execute: <T,>(command: string | object) => {
            sent.push(typeof command === "string" ? command : JSON.stringify(command));
            const answer = command === "get_par" ? reading.promise : execute();
            return answer.then((result): CommandResult<T> => ({ ...result, data: undefined }));
          },
          destroy: vi.fn(),
        }),
    };
    const version = { ...TARGET.version, captureProcedure: PROMPTED_READING };
    const view = openRun({ ...TARGET, executor, version });
    fireEvent.press(screen.getByText("run.start"));
    fireEvent.press(await screen.findByText("prompt.continue"));
    await waitFor(() => expect(sent).toContain("get_par"));
    const [lit = ""] = sent;

    execute.mockResolvedValue({ success: false, error: new Error("No reply") });
    view.unmount();
    reading.resolve({ success: true });

    await waitFor(() =>
      expect(mocks.showAlert).toHaveBeenCalledExactlyOnceWith("run.title", LIGHT),
    );
    expect(sent).toEqual([lit, "get_par", lit.replace(",200,", ",0,")]);
  });

  it("goes back from a run closed with its light switched off", async () => {
    await startLit();

    fireEvent.press(screen.getByLabelText("run.close"));

    await waitFor(() => expect(mocks.back).toHaveBeenCalledTimes(1));
    await act(() => Promise.resolve());
    expect(screen.queryByText(LIGHT)).toBeNull();
  });

  describe("while an Ambit is asked what it holds, ahead of the first step", () => {
    async function startAsking() {
      const ambit = new AmbitDriver();
      const state = deferred<AmbitDeviceState>();
      vi.spyOn(ambit, "readDeviceState").mockReturnValue(state.promise);
      const send = vi.spyOn(ambit, "execute").mockResolvedValue({ success: true });
      const executor = { ...EXECUTOR, calibrationDriver: () => Promise.resolve(ambit) };

      openRun({ ...TARGET, executor });
      fireEvent.press(screen.getByText("run.start"));
      await settle();
      const answer = () =>
        state.resolve({ family: "ambit", coefficients: { spec: 1.1 }, isComplete: true });
      return { send, answer };
    }

    it("sends nothing more and asks nothing once the run is closed, and goes back once", async () => {
      const { send, answer } = await startAsking();

      fireEvent.press(screen.getByLabelText("run.close"));
      fireEvent.press(screen.getByLabelText("run.close"));
      answer();
      await settle();

      expect(send).not.toHaveBeenCalled();
      expect(screen.queryByText("Hold the sensor to the target")).toBeNull();
      expect(mocks.back).toHaveBeenCalledTimes(1);
    });

    it("ends there once the run is stopped", async () => {
      const { send, answer } = await startAsking();

      fireEvent.press(screen.getByText("run.stop"));
      answer();

      expect(await screen.findByText("end.cancelled")).toBeTruthy();
      expect(send).not.toHaveBeenCalled();
      expect(mocks.createRun).not.toHaveBeenCalled();
    });
  });

  describe("with another sensor's run started before it is done", () => {
    const WITH_CHECK: CalibrationRunTarget = {
      ...TARGET,
      version: {
        ...TARGET.version,
        captureProcedure: {
          ...TARGET.version.captureProcedure,
          verify: [
            { kind: "set", instrument: "dut", set: "led_setting", value: 200 },
            { kind: "operator", prompt: "Cover the sensor" },
          ],
        },
      },
    };
    const OTHER: CalibrationRunTarget = {
      ...TARGET,
      device: { type: "usb", id: "usb-other", name: "Ambit" },
      sensor: { ...TARGET.sensor, id: "99999999-9999-4999-8999-999999999999", name: "Other" },
    };

    /** The first run, read and recorded, with its review open. */
    async function reviewFirst() {
      mocks.createRun.mockResolvedValue(RUN);
      const first = await startLit(WITH_CHECK);
      fireEvent.press(screen.getByText("prompt.continue"));
      await screen.findByText("review.approve");
      return first;
    }

    /** The first run, approved, with its write on its way to the sensor. */
    async function writeFirst() {
      const written = deferred<CalibrationWriteOutcome>();
      mocks.writeBlocks.mockReturnValue(written.promise);
      const first = await reviewFirst();
      fireEvent.press(screen.getByText("review.approve"));
      fireEvent.press(await screen.findByText("confirm.write"));
      await screen.findByText("run.writing");
      await waitFor(() => expect(mocks.writeBlocks).toHaveBeenCalled());
      return { first, written };
    }

    async function closeAndStartOther(first: ReturnType<typeof openRun>) {
      fireEvent.press(screen.getByLabelText("run.close"));
      await waitFor(() => expect(mocks.back).toHaveBeenCalledTimes(1));
      first.unmount();
      await startLit(OTHER);
      execute.mockClear();
    }

    it("closes only once its write is on record, and says so while it waits", async () => {
      const { written } = await writeFirst();
      expect(screen.queryByText("run.closingWrite")).toBeNull();

      fireEvent.press(screen.getByLabelText("run.close"));

      expect(await screen.findByText("run.closingWrite")).toBeTruthy();
      await settle();
      expect(mocks.back).not.toHaveBeenCalled();

      written.resolve({ results: { par: { verified: true, exchanges: [] } } });

      await waitFor(() => expect(mocks.back).toHaveBeenCalledTimes(1));
      expect(mocks.reportWrite).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("run.checking")).toBeNull();
    });

    it("records what it wrote after its screen went away, and leaves the other run where it is", async () => {
      const { first, written } = await writeFirst();
      first.unmount();
      await startLit(OTHER);
      execute.mockClear();

      written.resolve({ results: { par: { verified: true, exchanges: [] } } });
      await settle();

      expect(mocks.reportWrite).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ calibrationId: CALIBRATION.id, verification: undefined }),
      );
      expect(execute).not.toHaveBeenCalled();
      expect(screen.getByText("Hold the sensor to the target")).toBeTruthy();
      expect(screen.queryByText("run.checking")).toBeNull();
    });

    it("never offers its coefficients to the other sensor", async () => {
      const approval = deferred<DeviceCalibration>();
      mocks.approveRun.mockReturnValue(approval.promise);
      const first = await reviewFirst();
      fireEvent.press(screen.getByText("review.approve"));
      await closeAndStartOther(first);

      approval.resolve(CALIBRATION);
      await settle();

      expect(screen.queryByText("confirm.write")).toBeNull();
      expect(screen.getByText("Hold the sensor to the target")).toBeTruthy();
    });
  });

  describe("with its fit up for review", () => {
    const IN_FORCE = { par: { coefficients: { slope: 0.9 } } };

    function targetAt(version: number): CalibrationRunTarget {
      const captureProcedure: CalibrationRunTarget["version"]["captureProcedure"] = {
        instruments: [{ role: "dut" }],
        steps: [{ kind: "operator", prompt: "Ready" }],
      };
      return { ...TARGET, version: { ...TARGET.version, version, captureProcedure } };
    }

    async function reviewed(client?: QueryClient) {
      const view = openRun(targetAt(2), client);
      fireEvent.press(screen.getByText("run.start"));
      fireEvent.press(await screen.findByText("prompt.continue"));
      expect(await screen.findByText("review.title")).toBeTruthy();
      return view;
    }

    beforeEach(() => {
      mocks.createRun.mockResolvedValue({
        ...RUN,
        blocks: { par: { status: "computed", coefficients: { slope: 0.96 } } },
      });
    });

    it("says nothing was in force once the sensor's calibration was read and there is none", async () => {
      await reviewed();

      expect(await screen.findByText("review.nothingInForce")).toBeTruthy();
    });

    it("sets the fit beside what is in force once that was read", async () => {
      mocks.active.mockResolvedValue({ deviceId: TARGET.sensor.id, blocks: IN_FORCE });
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
      client.setQueryData(["iot", "active", { deviceId: TARGET.sensor.id }], null);
      const answer = deferred<unknown>();
      mocks.active.mockReturnValue(answer.promise);
      await reviewed(client);
      expect(screen.queryByText("review.nothingInForce")).toBeNull();

      answer.resolve({ deviceId: TARGET.sensor.id, blocks: IN_FORCE });

      expect(await screen.findByText('review.inForce {"value":"0.9"}')).toBeTruthy();
    });

    it("names the version the operator started with, whatever is released during the run", async () => {
      const view = await reviewed();

      view.rerender(<CalibrationRunBody target={targetAt(3)} definitionName="Ambit LED" />);

      expect(screen.getByText('run.heading {"definition":"Ambit LED","version":2}')).toBeTruthy();
    });
  });
});
