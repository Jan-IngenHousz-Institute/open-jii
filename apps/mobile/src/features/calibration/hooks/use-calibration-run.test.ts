import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  canWriteAgain,
  isSessionComplete,
  replacedOnSensor,
} from "~/features/calibration/domain/calibration-session";
import { useOpenRunStore } from "~/features/calibration/stores/use-open-run-store";
import { useSensorWriteStore } from "~/features/calibration/stores/use-sensor-write-store";
import type { DeviceCommandExecutor } from "~/features/connection/services/device-command-executor";
import { deferred } from "~/shared/testing/deferred";
import type { Device } from "~/shared/types/device";

import type {
  CalibrationDefinitionVersion,
  CalibrationRun,
  DeviceCalibration,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type {
  AmbitDeviceState,
  CalibrationWriteOutcome,
  CalibrationWriteResults,
  IDeviceDriver,
} from "@repo/iot";
import { AmbitDriver } from "@repo/iot";

import type { CaptureOutcome } from "./use-calibration-capture";
import { useCalibrationRun } from "./use-calibration-run";
import type { CalibrationRunTarget } from "./use-calibration-run";

const mocks = vi.hoisted(() => ({
  createRun: vi.fn<(body: Record<string, unknown>) => Promise<unknown>>(),
  requestLimits: new Map<string, unknown>(),
  approveRun: vi.fn<(body: { runId: string }) => Promise<unknown>>(),
  rejectRun: vi.fn<(body: { runId: string }) => Promise<unknown>>(),
  reportWrite: vi.fn<(body: Record<string, unknown>) => Promise<unknown>>(),
  writeBlocks: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  capture: vi.fn<(procedure: unknown) => Promise<CaptureOutcome>>(),
  verify: vi.fn<(procedure: unknown) => Promise<CaptureOutcome>>(),
  leave: vi.fn<() => Promise<boolean>>(),
  calibration: vi.fn<(input: unknown) => Promise<unknown>>(),
  showAlert: vi.fn<(title: string, message: string) => void>(),
  connected: vi.fn<() => Promise<{ id: string }[]>>(),
}));

function mutation(name: string, call: (body: never) => Promise<unknown>) {
  return {
    mutationOptions: ({ context, ...options }: Record<string, unknown>) => {
      mocks.requestLimits.set(name, context);
      return { mutationFn: call, ...options };
    },
  };
}

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      key: () => ["iot"],
      createCalibrationRun: mutation("create", (body) => mocks.createRun(body)),
      approveCalibrationRun: mutation("approve", (body) => mocks.approveRun(body)),
      rejectCalibrationRun: mutation("reject", (body) => mocks.rejectRun(body)),
      reportDeviceCalibrationWrite: mutation("report", (body) => mocks.reportWrite(body)),
      getRunDeviceCalibration: {
        queryOptions: ({ input, ...options }: { input: unknown } & Record<string, unknown>) => ({
          ...options,
          queryKey: ["iot", "calibration", input],
          queryFn: () => mocks.calibration(input),
        }),
      },
    },
  },
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  }),
}));
vi.mock("~/shared/ui/AlertDialog", () => ({
  showAlert: (title: string, message: string) => mocks.showAlert(title, message),
}));
vi.mock("~/features/connection/services/device-connection-manager/device-queries", () => ({
  getConnectedDevices: () => mocks.connected(),
}));
vi.mock("./use-calibration-capture", () => ({
  useCalibrationCapture: (
    procedure: unknown,
    _device: unknown,
    executor: DeviceCommandExecutor | undefined,
  ) => ({
    capture: async (readFirst: (driver: IDeviceDriver) => Promise<void>) => {
      if (executor !== undefined) await readFirst(await executor.calibrationDriver());
      return mocks.capture(procedure);
    },
    verify: () => mocks.verify(procedure),
    leave: mocks.leave,
  }),
}));
vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  writeCalibrationBlocks: (...args: unknown[]) => mocks.writeBlocks(...args),
}));

const DEVICE: Device = { type: "usb", id: "usb-minipar", name: "MiniPAR" };

const SENSOR: IotDevice = {
  id: "11111111-1111-4111-8111-111111111111",
  thingName: "minipar_a4cf126b3e01",
  thingArn: null,
  serialNumber: "A4:CF:12:6B:3E:01",
  name: "Bench MiniPAR",
  deviceType: "minipar",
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
};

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
  createdBy: SENSOR.createdBy,
  createdAt: "2026-12-01T00:00:00.000Z",
};

const RUN: CalibrationRun = {
  id: "44444444-4444-4444-8444-444444444444",
  definitionId: VERSION.definitionId,
  definitionVersion: VERSION.version,
  definitionVersionId: VERSION.id,
  deviceId: SENSOR.id,
  requestedBy: SENSOR.createdBy,
  unitName: null,
  sittingId: null,
  inputSource: "bench_wizard",
  status: "computed",
  blocks: { par: { status: "computed", coefficients: { slope: 0.96, intercept: -1.08 } } },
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

const CALIBRATION: DeviceCalibration = {
  id: "77777777-7777-4777-8777-777777777777",
  deviceId: SENSOR.id,
  runId: RUN.id,
  blocks: { par: { coefficients: { slope: 0.96, intercept: -1.08 } } },
  approvedBy: SENSOR.createdBy,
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

const PAYLOAD = { dark: [{ par_raw: 148.2 }] };
const CHECKED = { check: [{ par: 150 }] };

const WITH_CHECK: CalibrationDefinitionVersion = {
  ...VERSION,
  captureProcedure: {
    ...VERSION.captureProcedure,
    verify: [
      {
        kind: "read",
        series: "check",
        read: [{ instrument: "dut", command: "get_par", as: "par" }],
      },
    ],
  },
};

const REPLACED_AT = "2026-12-02T00:00:00.000Z";

/** The approved calibration with a second block, the named ones replaced by later approvals. */
function twoBlocks(...replaced: string[]): DeviceCalibration {
  const replacedAt = (block: string) => (replaced.includes(block) ? REPLACED_AT : null);
  return {
    ...CALIBRATION,
    blocks: { ...CALIBRATION.blocks, spec: { coefficients: { gain: 0.8 } } },
    supersededAt: replaced.length === 2 ? REPLACED_AT : null,
    blockSupersededAt: { par: replacedAt("par"), spec: replacedAt("spec") },
    blockWrittenAt: { par: null, spec: null },
  };
}

const VERIFIED = { verified: true, exchanges: [] };
const NOT_VERIFIED = {
  verified: false,
  error: "read back 0.9",
  exchanges: [{ command: "cal_par_slope,0.96", reply: null, error: "Command timeout" }],
};

/** What a write leaves: its results, and what the sensor reported of itself after them. */
function outcomeOf(
  results: CalibrationWriteResults,
  postInfo: Record<string, unknown> = { fw: "1.4.0" },
): CalibrationWriteOutcome {
  return { results, postInfo };
}

let queryClient: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client: queryClient }, children);
}

function executorOf(driver: IDeviceDriver): DeviceCommandExecutor {
  return {
    execute: vi.fn(),
    cancel: vi.fn(),
    getIdentity: vi.fn(),
    readSerialOverInfo: vi.fn(),
    onProgress: vi.fn(),
    calibrationDriver: () => Promise.resolve(driver),
    destroy: vi.fn(),
  };
}

function targetWith(overrides: Partial<CalibrationRunTarget> = {}): CalibrationRunTarget {
  const driver: IDeviceDriver = {
    initialize: vi.fn(),
    execute: vi.fn(),
    destroy: vi.fn(),
    getDeviceIdentity: () => Promise.resolve({ family: "minipar", raw: { fw: "1.4.0" } }),
  };
  return {
    device: DEVICE,
    executor: executorOf(driver),
    identity: { family: "minipar", firmwareVersion: "1.4.0", raw: { fw: "1.4.0" } },
    sensor: SENSOR,
    family: "minipar",
    definitionId: VERSION.definitionId,
    version: VERSION,
    reportedSerial: "a4:cf:12:6b:3e:01",
    ...overrides,
  };
}

function renderRun(target = targetWith()) {
  return renderHook(() => useCalibrationRun(target), { wrapper });
}

function refusedWith(code: string, details: Record<string, unknown>) {
  const error = new ORPCError("CONFLICT", { message: "Refused", data: { code, details } });
  return Object.assign(error, { status: 409 });
}

function isHeld() {
  return useSensorWriteStore.getState().writing.has(SENSOR.id);
}

function sessionNow(view: ReturnType<typeof renderRun>) {
  return view.result.current.session;
}

async function approvedSession(view: Pick<ReturnType<typeof renderRun>, "result">) {
  await act(() => view.result.current.start());
  await act(() => view.result.current.approve(RUN.id));
}

beforeEach(() => {
  vi.clearAllMocks();
  useSensorWriteStore.setState({ writing: new Set() });
  queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });

  mocks.capture.mockResolvedValue({ kind: "captured", payload: PAYLOAD, skipped: [] });
  mocks.createRun.mockResolvedValue(RUN);
  mocks.approveRun.mockResolvedValue(CALIBRATION);
  mocks.rejectRun.mockResolvedValue(undefined);
  mocks.reportWrite.mockResolvedValue(CALIBRATION);
  mocks.leave.mockResolvedValue(false);
  mocks.calibration.mockResolvedValue(CALIBRATION);
  mocks.connected.mockResolvedValue([DEVICE]);
});

describe("useCalibrationRun", () => {
  it("records the run against the registered device at its version, firmware and reported serial", async () => {
    const view = renderRun();

    await act(() => view.result.current.start());

    expect(mocks.createRun).toHaveBeenCalledWith({
      deviceId: SENSOR.id,
      definitionId: VERSION.definitionId,
      definitionVersion: 2,
      payload: PAYLOAD,
      skippedSeries: undefined,
      firmwareVersion: "1.4.0",
      reportedSerial: "a4:cf:12:6b:3e:01",
      preInfo: { fw: "1.4.0" },
    });
    expect(sessionNow(view)).toMatchObject({ phase: "reviewing", run: RUN });
  });

  it("waits for the fit as long as the server may take, and for no other request", () => {
    renderRun();

    expect(Object.fromEntries(mocks.requestLimits)).toEqual({
      create: { timeoutMs: 60_000 },
      approve: undefined,
      reject: undefined,
      report: undefined,
    });
  });

  it("is open for as long as its screen is, whatever other run opens or closes meanwhile", () => {
    const openRuns = () => useOpenRunStore.getState().runs.size;
    const first = renderRun();
    const second = renderRun();
    expect(openRuns()).toBe(2);

    first.unmount();
    expect(openRuns()).toBe(1);

    second.unmount();
    expect(openRuns()).toBe(0);
  });

  it("ends a stopped capture as cancelled and records nothing", async () => {
    mocks.capture.mockResolvedValue({ kind: "stopped", partial: {} });
    const view = renderRun();

    await act(() => view.result.current.start());

    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(sessionNow(view).end).toEqual({ kind: "cancelled" });
    expect(isSessionComplete(sessionNow(view))).toBe(false);
  });

  it("ends with the server's reason code when it refuses the run", async () => {
    mocks.createRun.mockRejectedValue(
      refusedWith("UNIT_MISMATCH", { deviceSerial: "A4:CF:12:6B:3E:01", reportedSerial: "x" }),
    );
    const view = renderRun();

    await act(() => view.result.current.start());

    expect(sessionNow(view).end).toEqual({
      kind: "refused",
      refusal: {
        kind: "reason",
        reason: {
          code: "UNIT_MISMATCH",
          details: { deviceSerial: "A4:CF:12:6B:3E:01", reportedSerial: "x" },
        },
      },
    });
    expect(isSessionComplete(sessionNow(view))).toBe(false);
  });

  it("ends for good on a refusal under a code the phone does not know, in the server's words", async () => {
    mocks.createRun.mockRejectedValue(refusedWith("A_LATER_CODE", { deviceSerial: "MP-07" }));
    const view = renderRun();

    await act(() => view.result.current.start());

    expect(sessionNow(view).end).toEqual({
      kind: "refused",
      refusal: { kind: "refused", message: "Refused" },
    });
  });

  it("keeps the run open when no answer to the approval came, and goes on with what the server answers the second time", async () => {
    // The first approval may have landed: the server then answers the second with the same calibration.
    mocks.approveRun.mockRejectedValueOnce(new TypeError("Network request failed"));
    const view = renderRun();
    await approvedSession(view);
    expect(sessionNow(view)).toMatchObject({
      phase: "reviewing",
      decisionFailure: { kind: "unreachable" },
    });

    await act(() => view.result.current.approve(RUN.id));

    expect(mocks.approveRun).toHaveBeenCalledTimes(2);
    expect(sessionNow(view)).toMatchObject({ phase: "confirming", calibration: CALIBRATION });
  });

  it("offers no write when the second approval is answered with a calibration replaced since", async () => {
    const supersededAt = "2026-12-02T00:00:00.000Z";
    mocks.approveRun
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockResolvedValueOnce({ ...CALIBRATION, supersededAt });
    const view = renderRun();
    await approvedSession(view);

    await act(() => view.result.current.approve(RUN.id));

    expect(sessionNow(view).end).toEqual({
      kind: "refused",
      refusal: {
        kind: "reason",
        reason: { code: "CALIBRATION_SUPERSEDED", details: { supersededAt } },
      },
    });
  });

  it("keeps the readings when recording the run fails, and sends the same ones again", async () => {
    mocks.createRun.mockRejectedValueOnce(new TypeError("Network request failed"));
    const view = renderRun();
    await act(() => view.result.current.start());
    expect(sessionNow(view).end).toEqual({ kind: "unsubmitted", refusal: { kind: "unreachable" } });

    await act(() => view.result.current.retrySubmit());

    expect(mocks.capture).toHaveBeenCalledTimes(1);
    expect(mocks.createRun).toHaveBeenCalledTimes(2);
    expect(mocks.createRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ payload: PAYLOAD, preInfo: { fw: "1.4.0" } }),
    );
    expect(sessionNow(view)).toMatchObject({ phase: "reviewing", run: RUN, end: null });
  });

  it("asks for the write confirmation once the run is approved", async () => {
    const view = renderRun();

    await approvedSession(view);

    expect(mocks.approveRun).toHaveBeenCalledWith({ runId: RUN.id });
    expect(sessionNow(view)).toMatchObject({ phase: "confirming", calibration: CALIBRATION });
  });

  it("ends a rejected run with nothing written", async () => {
    const view = renderRun();
    await act(() => view.result.current.start());

    await act(() => view.result.current.reject(RUN.id));

    expect(mocks.rejectRun).toHaveBeenCalledWith({ runId: RUN.id });
    expect(sessionNow(view).end).toEqual({ kind: "rejected" });
    expect(mocks.writeBlocks).not.toHaveBeenCalled();
  });

  it("is complete only once every block is verified on the sensor and the write is on record", async () => {
    mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED }));
    const view = renderRun();
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.writeBlocks).toHaveBeenCalledWith(
      expect.anything(),
      "minipar",
      CALIBRATION.blocks,
    );
    expect(mocks.reportWrite).toHaveBeenCalledWith({
      calibrationId: CALIBRATION.id,
      writeId: sessionNow(view).writeId,
      writeResults: { par: { verified: true } },
      exchanges: { par: [] },
      postInfo: { fw: "1.4.0" },
      verification: undefined,
      reportedSerial: "a4:cf:12:6b:3e:01",
    });
    expect(sessionNow(view).end).toEqual({ kind: "written" });
    expect(isSessionComplete(sessionNow(view))).toBe(true);
  });

  it("never reads a write verified only in part as complete", async () => {
    const results: CalibrationWriteResults = { par: VERIFIED, spec: NOT_VERIFIED };
    mocks.writeBlocks.mockResolvedValue(outcomeOf(results));
    const view = renderRun();
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(sessionNow(view).end).toEqual({ kind: "partlyWritten" });
    expect(isSessionComplete(sessionNow(view))).toBe(false);
  });

  it("keeps a write the server did not record open to report again, under the same write id", async () => {
    mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED }));
    mocks.reportWrite.mockRejectedValueOnce(new TypeError("Network request failed"));
    const view = renderRun();
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(sessionNow(view).end).toEqual({
      kind: "unrecorded",
      refusal: { kind: "unreachable" },
      reach: "written",
    });
    expect(isSessionComplete(sessionNow(view))).toBe(false);

    const writeId = sessionNow(view).writeId;
    await act(() => view.result.current.retryReport());

    expect(mocks.writeBlocks).toHaveBeenCalledTimes(1);
    expect(mocks.reportWrite).toHaveBeenLastCalledWith(
      expect.objectContaining({ writeId, postInfo: { fw: "1.4.0" } }),
    );
    expect(sessionNow(view).end).toEqual({ kind: "written" });
  });

  it("checks the sensor even when the first report failed, and the retry carries the check and the state after the write", async () => {
    mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED }));
    mocks.reportWrite.mockRejectedValueOnce(new TypeError("Network request failed"));
    mocks.verify.mockResolvedValue({ kind: "captured", payload: CHECKED, skipped: [] });
    const view = renderRun(targetWith({ version: WITH_CHECK }));
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.verify).toHaveBeenCalledTimes(1);
    expect(sessionNow(view).end).toEqual({
      kind: "unrecorded",
      refusal: { kind: "unreachable" },
      reach: "written",
    });

    await act(() => view.result.current.retryReport());

    expect(mocks.reportWrite).toHaveBeenCalledTimes(2);
    expect(mocks.reportWrite).toHaveBeenLastCalledWith(
      expect.objectContaining({
        writeId: sessionNow(view).writeId,
        postInfo: { fw: "1.4.0" },
        verification: CHECKED,
      }),
    );
    expect(sessionNow(view).end).toEqual({ kind: "written" });
  });

  describe("a calibration that later approvals replaced blocks of while its screen was open", () => {
    beforeEach(() => {
      mocks.approveRun.mockResolvedValue(twoBlocks());
      mocks.reportWrite.mockResolvedValue(twoBlocks());
    });

    it("is read again before the first byte, and only what is still in force is written", async () => {
      mocks.calibration.mockResolvedValue(twoBlocks("spec"));
      mocks.reportWrite.mockResolvedValue(twoBlocks("spec"));
      mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED }));
      const view = renderRun();
      await approvedSession(view);

      await act(() => view.result.current.write(twoBlocks()));

      expect(mocks.writeBlocks).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        "minipar",
        CALIBRATION.blocks,
      );
      expect(sessionNow(view).end).toEqual({ kind: "written" });
    });

    it("sends nothing once every block is replaced, and says so", async () => {
      mocks.calibration.mockResolvedValue(twoBlocks("par", "spec"));
      const view = renderRun();
      await approvedSession(view);

      await act(() => view.result.current.write(twoBlocks()));

      expect(mocks.writeBlocks).not.toHaveBeenCalled();
      expect(mocks.reportWrite).not.toHaveBeenCalled();
      expect(sessionNow(view).end).toEqual({
        kind: "refused",
        refusal: {
          kind: "reason",
          reason: { code: "CALIBRATION_SUPERSEDED", details: { supersededAt: REPLACED_AT } },
        },
      });
    });

    it("is written as the session holds it when that read fails", async () => {
      mocks.calibration.mockRejectedValue(new TypeError("Network request failed"));
      mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED, spec: VERIFIED }));
      const view = renderRun();
      await approvedSession(view);

      await act(() => view.result.current.write(twoBlocks()));

      expect(mocks.calibration).toHaveBeenCalledExactlyOnceWith({ runId: RUN.id });
      expect(mocks.writeBlocks).toHaveBeenCalledWith(
        expect.anything(),
        "minipar",
        twoBlocks().blocks,
      );
      expect(sessionNow(view).end).toEqual({ kind: "written" });
    });

    it("never ends as written when the report's answer calls a written block replaced", async () => {
      mocks.calibration.mockResolvedValue(twoBlocks());
      mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED, spec: VERIFIED }));
      mocks.reportWrite.mockResolvedValue(twoBlocks("par"));
      const view = renderRun();
      await approvedSession(view);

      await act(() => view.result.current.write(twoBlocks()));

      expect(sessionNow(view).end).toEqual({ kind: "replaced", reach: "written" });
      expect(replacedOnSensor(sessionNow(view))).toEqual(["par"]);
      expect(isSessionComplete(sessionNow(view))).toBe(false);
    });
  });

  it("asks to confirm again when the sensor reconnected while the calibration was read", async () => {
    const reading = deferred<DeviceCalibration>();
    mocks.calibration.mockReturnValue(reading.promise);
    const view = renderHook(({ target }) => useCalibrationRun(target), {
      wrapper,
      initialProps: { target: targetWith() },
    });
    await approvedSession(view);
    const written = view.result.current.write(CALIBRATION);
    await vi.waitFor(() => expect(mocks.calibration).toHaveBeenCalled());

    view.rerender({ target: targetWith() });
    reading.resolve(CALIBRATION);
    await act(() => written);

    expect(mocks.writeBlocks).not.toHaveBeenCalled();
    expect(view.result.current.session).toMatchObject({
      phase: "confirming",
      writeObstacle: { kind: "disconnected" },
    });
  });

  it("reports what a stopped check read, and the write stands", async () => {
    mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED }));
    mocks.verify.mockResolvedValue({ kind: "stopped", partial: CHECKED });
    const view = renderRun(targetWith({ version: WITH_CHECK }));
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.reportWrite).toHaveBeenLastCalledWith(
      expect.objectContaining({ verification: CHECKED }),
    );
    expect(sessionNow(view).end).toEqual({ kind: "written" });
  });

  describe("closed during a write", () => {
    function renderWriting(target = targetWith({ version: WITH_CHECK })) {
      return renderHook(({ target }) => useCalibrationRun(target), {
        wrapper,
        initialProps: { target },
      });
    }

    /** A run whose write is on its way, and what closing it has come to so far. */
    async function closeWhileWriting() {
      const writing = deferred<CalibrationWriteOutcome>();
      mocks.writeBlocks.mockReturnValue(writing.promise);
      const view = renderWriting();
      await approvedSession(view);
      void view.result.current.write(CALIBRATION);
      await vi.waitFor(() => expect(mocks.writeBlocks).toHaveBeenCalled());

      const closed = vi.fn<(hasToTell: boolean) => void>();
      act(() => void view.result.current.leave().then(closed));
      await act(() => Promise.resolve());
      return { view, writing, closed };
    }

    it("waits for the write and its report, starts no check, and ends as written", async () => {
      const report = deferred<DeviceCalibration>();
      mocks.reportWrite.mockReturnValue(report.promise);
      const { view, writing, closed } = await closeWhileWriting();
      expect(view.result.current.session.isClosing).toBe(true);
      expect(closed).not.toHaveBeenCalled();

      writing.resolve(outcomeOf({ par: VERIFIED }));
      await vi.waitFor(() => expect(mocks.reportWrite).toHaveBeenCalled());
      expect(closed).not.toHaveBeenCalled();

      report.resolve(CALIBRATION);
      await vi.waitFor(() => expect(closed).toHaveBeenCalledWith(false));
      expect(mocks.reportWrite).toHaveBeenCalledTimes(1);
      expect(mocks.verify).not.toHaveBeenCalled();
      expect(view.result.current.session.end).toEqual({ kind: "written" });
    });

    it("stays at the end of a write that was not verified", async () => {
      const { view, writing, closed } = await closeWhileWriting();

      writing.resolve(outcomeOf({ par: NOT_VERIFIED }));

      await vi.waitFor(() => expect(closed).toHaveBeenCalledWith(true));
      expect(view.result.current.session).toMatchObject({
        end: { kind: "unverified" },
        isClosing: false,
      });
    });

    it("stops waiting once the sensor went away, and says what it may hold", async () => {
      const { view, closed } = await closeWhileWriting();

      view.rerender({ target: targetWith({ version: WITH_CHECK, executor: undefined }) });

      await vi.waitFor(() => expect(closed).toHaveBeenCalledWith(false));
      expect(mocks.showAlert).toHaveBeenCalledExactlyOnceWith("run.title", "end.unverified");
    });

    it("sends nothing of a write that had not started", async () => {
      const reading = deferred<DeviceCalibration>();
      mocks.calibration.mockReturnValue(reading.promise);
      const view = renderRun();
      await approvedSession(view);
      const written = view.result.current.write(CALIBRATION);
      await vi.waitFor(() => expect(mocks.calibration).toHaveBeenCalled());

      await expect(act(() => view.result.current.leave())).resolves.toBe(false);
      reading.resolve(CALIBRATION);
      await act(() => written);

      expect(mocks.writeBlocks).not.toHaveBeenCalled();
      expect(sessionNow(view).end).toEqual({ kind: "cancelled" });
    });
  });

  it("records an Ambit's stored configuration before the run, and what the write read after it", async () => {
    const ambit = new AmbitDriver();
    const before: AmbitDeviceState = {
      family: "ambit",
      coefficients: { spec: 1.1 },
      isComplete: true,
    };
    const afterWrite: AmbitDeviceState = {
      family: "ambit",
      coefficients: { spec: 1.2 },
      isComplete: true,
    };
    vi.spyOn(ambit, "readDeviceState").mockResolvedValueOnce(before);
    mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED }, { ...afterWrite }));
    const view = renderRun(targetWith({ executor: executorOf(ambit), family: "ambit" }));
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.createRun).toHaveBeenCalledWith(expect.objectContaining({ preInfo: before }));
    expect(mocks.reportWrite).toHaveBeenCalledWith(
      expect.objectContaining({ postInfo: afterWrite }),
    );
  });

  it("puts a write the sensor went away from on record, unverified and open to write again", async () => {
    const cut = {
      verified: false,
      error: "Driver not initialized",
      exchanges: [
        { command: "cal_par_slope,0.96", reply: "0.96" },
        { command: "cal_par_intercept,-1.08", reply: null, error: "Driver not initialized" },
      ],
    };
    mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: cut }));
    mocks.connected.mockResolvedValue([]);
    const view = renderRun();
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.reportWrite).toHaveBeenCalledWith(
      expect.objectContaining({
        writeResults: { par: { verified: false, error: "Driver not initialized" } },
        exchanges: { par: cut.exchanges },
      }),
    );
    expect(sessionNow(view).end).toEqual({ kind: "unverified" });
    expect(canWriteAgain(sessionNow(view))).toBe(true);
  });

  it("writes the same calibration again after an unverified write, under a write id of its own", async () => {
    mocks.writeBlocks.mockResolvedValueOnce(outcomeOf({ par: NOT_VERIFIED }));
    const view = renderRun();
    await approvedSession(view);
    await act(() => view.result.current.write(CALIBRATION));
    expect(sessionNow(view).end).toEqual({ kind: "unverified" });
    const firstWriteId = sessionNow(view).writeId;

    act(() => view.result.current.writeAgain());
    expect(sessionNow(view)).toMatchObject({ phase: "confirming", calibration: CALIBRATION });
    mocks.writeBlocks.mockResolvedValueOnce(outcomeOf({ par: VERIFIED }));
    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.reportWrite).toHaveBeenCalledTimes(2);
    expect(sessionNow(view).writeId).not.toBe(firstWriteId);
    expect(sessionNow(view).end).toEqual({ kind: "written" });
  });

  it("sends the last write's report once more before it writes again", async () => {
    mocks.writeBlocks.mockResolvedValueOnce(outcomeOf({ par: NOT_VERIFIED }));
    mocks.reportWrite.mockRejectedValueOnce(new TypeError("Network request failed"));
    const view = renderRun();
    await approvedSession(view);
    await act(() => view.result.current.write(CALIBRATION));
    expect(sessionNow(view).end).toMatchObject({ kind: "unrecorded", reach: "unverified" });
    const firstWriteId = sessionNow(view).writeId;

    act(() => view.result.current.writeAgain());
    mocks.writeBlocks.mockImplementationOnce(() => {
      expect(mocks.reportWrite).toHaveBeenCalledTimes(2);
      return Promise.resolve(outcomeOf({ par: VERIFIED }));
    });
    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.reportWrite.mock.calls.map(([body]) => body.writeId)).toEqual([
      firstWriteId,
      firstWriteId,
      sessionNow(view).writeId,
    ]);
    expect(sessionNow(view).end).toEqual({ kind: "written" });
  });

  it("writes again even when the last write's report still finds no server", async () => {
    mocks.writeBlocks.mockResolvedValueOnce(outcomeOf({ par: NOT_VERIFIED }));
    mocks.reportWrite
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockRejectedValueOnce(new TypeError("Network request failed"));
    const view = renderRun();
    await approvedSession(view);
    await act(() => view.result.current.write(CALIBRATION));

    act(() => view.result.current.writeAgain());
    mocks.writeBlocks.mockResolvedValueOnce(outcomeOf({ par: VERIFIED }));
    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.writeBlocks).toHaveBeenCalledTimes(2);
    expect(sessionNow(view).end).toEqual({ kind: "written" });
  });

  it("writes nothing more once the last write's report comes back as replaced", async () => {
    const supersededAt = "2026-12-02T00:00:00.000Z";
    mocks.writeBlocks.mockResolvedValueOnce(outcomeOf({ par: NOT_VERIFIED }));
    mocks.reportWrite
      .mockRejectedValueOnce(new TypeError("Network request failed"))
      .mockRejectedValueOnce(refusedWith("CALIBRATION_SUPERSEDED", { supersededAt }));
    const view = renderRun();
    await approvedSession(view);
    await act(() => view.result.current.write(CALIBRATION));

    act(() => view.result.current.writeAgain());
    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.writeBlocks).toHaveBeenCalledTimes(1);
    expect(sessionNow(view)).toMatchObject({
      phase: "ended",
      end: {
        kind: "unrecorded",
        reach: "unverified",
        refusal: {
          kind: "reason",
          reason: { code: "CALIBRATION_SUPERSEDED", details: { supersededAt } },
        },
      },
    });
  });

  it("goes back to the confirmation when the sensor was gone before anything was sent", async () => {
    const view = renderRun(targetWith({ executor: undefined }));
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.writeBlocks).not.toHaveBeenCalled();
    expect(sessionNow(view)).toMatchObject({
      phase: "confirming",
      calibration: CALIBRATION,
      writeObstacle: { kind: "disconnected" },
      end: null,
    });
  });

  it("goes back to the confirmation with the reason when the connection gives no driver", async () => {
    const driver = new AmbitDriver();
    vi.spyOn(driver, "readDeviceState").mockRejectedValue(new Error("silent"));
    const executor: DeviceCommandExecutor = {
      ...executorOf(driver),
      calibrationDriver: vi
        .fn<DeviceCommandExecutor["calibrationDriver"]>()
        .mockResolvedValueOnce(driver)
        .mockRejectedValue(new Error("Port is busy")),
    };
    const view = renderRun(targetWith({ executor }));
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.writeBlocks).not.toHaveBeenCalled();
    expect(sessionNow(view)).toMatchObject({
      phase: "confirming",
      writeObstacle: { kind: "failed", message: "Port is busy" },
    });
  });

  describe("a run whose screen went away by itself while it wrote", () => {
    async function goAwayDuringWrite(
      writing: Promise<CalibrationWriteOutcome>,
      target = targetWith(),
    ) {
      mocks.writeBlocks.mockReturnValue(writing);
      const view = renderRun(target);
      await approvedSession(view);
      const written = view.result.current.write(CALIBRATION);
      await vi.waitFor(() => expect(mocks.writeBlocks).toHaveBeenCalled());

      view.unmount();
      return { written, later: renderRun() };
    }

    it("puts the write on record and leaves the later run as it was", async () => {
      const writing = deferred<CalibrationWriteOutcome>();
      const { written, later } = await goAwayDuringWrite(
        writing.promise,
        targetWith({ version: WITH_CHECK }),
      );
      const asOpened = sessionNow(later);
      expect(isHeld()).toBe(true);

      mocks.reportWrite.mockImplementation(() => {
        expect(isHeld()).toBe(false);
        return Promise.resolve(CALIBRATION);
      });
      writing.resolve(outcomeOf({ par: VERIFIED }));
      await act(() => written);

      expect(mocks.reportWrite).toHaveBeenCalledTimes(1);
      expect(mocks.verify).not.toHaveBeenCalled();
      expect(sessionNow(later)).toEqual(asOpened);
    });
  });

  it("records a check that outlived its run and leaves the later run as it was", async () => {
    const checking = deferred<CaptureOutcome>();
    mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED }));
    mocks.verify.mockReturnValue(checking.promise);
    const view = renderRun(targetWith({ version: WITH_CHECK }));
    await approvedSession(view);
    const written = view.result.current.write(CALIBRATION);
    await vi.waitFor(() => expect(mocks.verify).toHaveBeenCalled());

    view.unmount();
    const later = renderRun();
    const asOpened = sessionNow(later);
    checking.resolve({ kind: "stopped", partial: CHECKED });
    await act(() => written);

    expect(mocks.reportWrite).toHaveBeenLastCalledWith(
      expect.objectContaining({ verification: CHECKED }),
    );
    expect(sessionNow(later)).toEqual(asOpened);
  });

  describe("a version released while a run is under way", () => {
    const NEWER: CalibrationDefinitionVersion = {
      ...VERSION,
      id: "88888888-8888-4888-8888-888888888888",
      version: 3,
    };

    function renderReleased(started: CalibrationDefinitionVersion) {
      const view = renderHook(({ target }) => useCalibrationRun(target), {
        wrapper,
        initialProps: { target: targetWith({ version: started }) },
      });
      const release = () => view.rerender({ target: targetWith({ version: NEWER }) });
      return { ...view, release };
    }

    it("sends the readings again under the version they were taken with", async () => {
      mocks.createRun.mockRejectedValueOnce(new TypeError("Network request failed"));
      const view = renderReleased(VERSION);
      await act(() => view.result.current.start());

      view.release();
      await act(() => view.result.current.retrySubmit());

      expect(mocks.createRun).toHaveBeenCalledTimes(2);
      expect(mocks.createRun).toHaveBeenLastCalledWith(
        expect.objectContaining({ definitionVersion: VERSION.version }),
      );
      expect(view.result.current.version).toEqual(VERSION);
    });

    it("checks the written sensor with the steps of the version it started with", async () => {
      mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED }));
      mocks.verify.mockResolvedValue({ kind: "captured", payload: CHECKED, skipped: [] });
      const view = renderReleased(WITH_CHECK);
      await approvedSession(view);

      view.release();
      await act(() => view.result.current.write(CALIBRATION));

      expect(mocks.verify).toHaveBeenCalledWith(WITH_CHECK.captureProcedure);
    });

    it("applies when it is there before the run starts", async () => {
      const view = renderReleased(VERSION);

      view.release();
      await act(() => view.result.current.start());

      expect(mocks.createRun).toHaveBeenCalledWith(
        expect.objectContaining({ definitionVersion: NEWER.version }),
      );
    });
  });

  it("reads the sensor again after a recorded write when the procedure has a check", async () => {
    mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED }));
    mocks.verify.mockResolvedValue({ kind: "captured", payload: CHECKED, skipped: [] });
    const view = renderRun(targetWith({ version: WITH_CHECK }));
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(mocks.reportWrite).toHaveBeenCalledTimes(2);
    expect(mocks.reportWrite).toHaveBeenLastCalledWith(
      expect.objectContaining({ verification: CHECKED }),
    );
    expect(sessionNow(view).end).toEqual({ kind: "written" });
  });

  it("keeps a check the server did not take open to record again", async () => {
    mocks.writeBlocks.mockResolvedValue(outcomeOf({ par: VERIFIED }));
    mocks.reportWrite
      .mockResolvedValueOnce(CALIBRATION)
      .mockRejectedValueOnce(new TypeError("Network request failed"));
    mocks.verify.mockResolvedValue({ kind: "captured", payload: CHECKED, skipped: [] });
    const view = renderRun(targetWith({ version: WITH_CHECK }));
    await approvedSession(view);

    await act(() => view.result.current.write(CALIBRATION));

    expect(sessionNow(view).end).toEqual({
      kind: "unrecorded",
      refusal: { kind: "unreachable" },
      reach: "written",
    });

    await act(() => view.result.current.retryReport());

    expect(mocks.reportWrite).toHaveBeenLastCalledWith(
      expect.objectContaining({ verification: CHECKED }),
    );
    expect(sessionNow(view).end).toEqual({ kind: "written" });
  });

  it("ends a session left mid-run as cancelled, after the sensor is let go", async () => {
    const view = renderRun();

    await expect(act(() => view.result.current.leave())).resolves.toBe(false);

    expect(mocks.leave).toHaveBeenCalled();
    expect(sessionNow(view).end).toEqual({ kind: "cancelled" });
  });

  it("names a light left on when its screen goes away by itself", async () => {
    mocks.leave.mockResolvedValue(true);
    const view = renderRun();

    view.unmount();

    const message = `run.mayStillBeOn ${JSON.stringify({ name: "Bench MiniPAR" })}`;
    await vi.waitFor(() =>
      expect(mocks.showAlert).toHaveBeenCalledExactlyOnceWith("run.title", message),
    );
  });

  it("says nothing when its screen goes away with the light off", async () => {
    const view = renderRun();

    view.unmount();
    await vi.waitFor(() => expect(mocks.leave).toHaveBeenCalled());
    await Promise.resolve();

    expect(mocks.showAlert).not.toHaveBeenCalled();
  });

  it("says when the run it left may have left the sensor's light on", async () => {
    mocks.leave.mockResolvedValue(true);
    const view = renderRun();

    await expect(act(() => view.result.current.leave())).resolves.toBe(true);
    expect(sessionNow(view).end).toEqual({ kind: "cancelled" });
  });
});
