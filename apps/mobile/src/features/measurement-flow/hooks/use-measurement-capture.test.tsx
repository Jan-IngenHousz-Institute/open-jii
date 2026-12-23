// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import type { MeasurementContent } from "~/shared/measurements/flow-node";
import { trackProductEvent } from "~/shared/observability/product-events";
import { deferred } from "~/shared/testing/deferred";
import type { Device } from "~/shared/types/device";

import { useMeasurementCapture } from "./use-measurement-capture";

// The jsdom project has no setup file, so stub the storage the answers persist to.
vi.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: vi.fn(() => Promise.resolve(null)),
    setItem: vi.fn(() => Promise.resolve()),
    removeItem: vi.fn(() => Promise.resolve()),
  },
}));

const mocks = vi.hoisted(() => {
  const flowState = {
    nextStep: vi.fn(),
    setScanResults: vi.fn(),
    navigateToQuestionFromOverview: vi.fn(),
    devicePlan: undefined as { deviceId: string; targetCellId: string }[] | undefined,
    completeDevicePlan: vi.fn(),
    workbookRunId: "run-1" as string | undefined,
    currentFlowStep: 2,
    iterationCount: 0,
    flowNodes: [] as {
      id: string;
      name: string;
      type: string;
      content: unknown;
      isStart: boolean;
    }[],
  };
  const useMeasurementFlowStore = vi.fn(() => flowState);
  const flowListeners = new Set<() => void>();
  Object.assign(useMeasurementFlowStore, {
    getState: () => flowState,
    subscribe: (listener: () => void) => {
      flowListeners.add(listener);
      return () => flowListeners.delete(listener);
    },
  });
  const moveFlow = (moved: Partial<typeof flowState>) => {
    Object.assign(flowState, moved);
    flowListeners.forEach((listener) => listener());
  };

  const executorState = {
    executors: new Map<
      string,
      {
        identity?: { family?: string; firmwareVersion?: string };
        progress?: number;
        scanStartedAt?: number;
      }
    >(),
    progress: 0,
    scanStartedAt: 0,
  };
  const useScannerCommandExecutorStore = vi.fn(
    (selector: (state: typeof executorState) => unknown) => selector(executorState),
  );
  Object.assign(useScannerCommandExecutorStore, { getState: () => executorState });

  return {
    devices: [] as Device[],
    refetchConnectedDevices: vi.fn(),
    executeScanAll: vi.fn(),
    executeScanAssignments: vi.fn(),
    resetScan: vi.fn(),
    cancelAll: vi.fn(),
    openDeviceSheet: vi.fn(),
    playSound: vi.fn(),
    logWarn: vi.fn(),
    logError: vi.fn(),
    toastError: vi.fn(),
    resolveInlineCommand: vi.fn(),
    flowState,
    flowListeners,
    moveFlow,
    useMeasurementFlowStore,
    executorState,
    useScannerCommandExecutorStore,
    isScanning: false,
  };
});

vi.mock("~/features/connection/hooks/use-device-connection", () => ({
  useConnectedDevices: () => ({
    data: mocks.devices,
    refetch: mocks.refetchConnectedDevices,
  }),
}));
vi.mock("~/features/connection/hooks/use-multi-scanner", () => ({
  useMultiScanner: () => ({
    executeScanAll: mocks.executeScanAll,
    executeScanAssignments: mocks.executeScanAssignments,
    isScanning: mocks.isScanning,
    deviceStates: [],
    lastRound: null,
    reset: mocks.resetScan,
    cancelAll: mocks.cancelAll,
  }),
}));
vi.mock("~/features/connection/stores/use-device-sheet-store", () => ({
  useDeviceSheetStore: (selector: (state: { open: () => void }) => unknown) =>
    selector({ open: mocks.openDeviceSheet }),
}));
vi.mock("~/features/connection/stores/use-scanner-command-executor-store", () => ({
  useScannerCommandExecutorStore: mocks.useScannerCommandExecutorStore,
}));
vi.mock("~/features/measurement-flow/stores/use-measurement-flow-store", () => ({
  useMeasurementFlowStore: mocks.useMeasurementFlowStore,
}));
vi.mock("~/features/measurement-flow/utils/play-sound", () => ({
  playSound: mocks.playSound,
}));
vi.mock("~/features/connection/utils/classify-scan-error", () => ({
  classifyScanError: () => "unknown",
}));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("~/shared/observability/logger", () => ({
  createLogger: () => ({ warn: mocks.logWarn, error: mocks.logError }),
}));
vi.mock("sonner-native", () => ({ toast: { error: mocks.toastError } }));
vi.mock("~/shared/observability/product-events", () => ({ trackProductEvent: vi.fn() }));
vi.mock("@repo/api/transforms/command-payload", () => ({
  resolveInlineCommand: mocks.resolveInlineCommand,
}));

const DEVICE_A: Device = { id: "usb-a", type: "usb", name: "Device A" };
const DEVICE_B: Device = { id: "usb-b", type: "usb", name: "Device B" };
const DEVICE_C: Device = { id: "usb-c", type: "usb", name: "Device C" };
const DEVICE_D: Device = { id: "usb-d", type: "usb", name: "Device D" };
const DEVICE_E: Device = { id: "usb-e", type: "usb", name: "Device E" };

const CONTENT: MeasurementContent = {
  protocolId: "shared-protocol",
  protocol: { code: [{ set: [] }], name: "Shared protocol" },
};

describe("useMeasurementCapture", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.devices = [DEVICE_A, DEVICE_B];
    mocks.isScanning = false;
    mocks.refetchConnectedDevices.mockResolvedValue({ data: [DEVICE_A, DEVICE_B] });
    mocks.cancelAll.mockResolvedValue(undefined);
    mocks.playSound.mockResolvedValue(undefined);
    mocks.resolveInlineCommand.mockImplementation((command: { content: string }) => {
      if (command.content === "bad") throw new Error("invalid inline command");
      return `resolved:${command.content}`;
    });
    Object.assign(mocks.flowState, {
      devicePlan: undefined,
      flowNodes: [],
      workbookRunId: "run-1",
      currentFlowStep: 2,
    });
    mocks.executorState.executors = new Map([
      ["usb-a", { identity: { family: "multispeq", firmwareVersion: "2.311" } }],
      ["usb-b", { identity: { family: "minipar", firmwareVersion: "1.04" } }],
    ]);
  });

  it("records a successful broadcast round in connection order and advances", async () => {
    mocks.executeScanAll.mockResolvedValue({
      successes: [
        { device: DEVICE_B, result: { value: 2 } },
        { device: DEVICE_A, result: { value: 1 } },
      ],
      failures: [],
    });
    const { result } = renderHook(() => useMeasurementCapture(CONTENT, "measurement-cell"));

    await act(async () => result.current.startScan());

    expect(mocks.executeScanAll).toHaveBeenCalledWith(CONTENT.protocol, [DEVICE_A, DEVICE_B]);
    expect(mocks.flowState.setScanResults).toHaveBeenCalledWith(
      [
        {
          device: {
            id: "usb-a",
            name: "Device A",
            family: "multispeq",
            firmwareVersion: "2.311",
          },
          result: { value: 1 },
        },
        {
          device: {
            id: "usb-b",
            name: "Device B",
            family: "minipar",
            firmwareVersion: "1.04",
          },
          result: { value: 2 },
        },
      ],
      "measurement-cell",
    );
    expect(mocks.resetScan).toHaveBeenCalledOnce();
    expect(mocks.playSound).toHaveBeenCalledOnce();
    expect(mocks.flowState.nextStep).toHaveBeenCalledOnce();
    expect(trackProductEvent).toHaveBeenCalledWith("measurement:scan_complete", {
      devices: 2,
      dispatch: false,
    });
  });

  it("does not dispatch a non-array protocol document to the scanner", async () => {
    const content: MeasurementContent = {
      protocolId: "string-protocol",
      protocol: { code: "device-defined source", name: "String protocol" },
    };
    const { result } = renderHook(() => useMeasurementCapture(content, "measurement-cell"));

    await act(async () => result.current.startScan());

    expect(mocks.toastError).toHaveBeenCalledWith(
      "measurementFlow:measurementNode.toast.protocolUnavailable",
    );
    expect(mocks.executeScanAll).not.toHaveBeenCalled();
  });

  it("resolves each dispatch target independently and preserves payload provenance", async () => {
    mocks.devices = [DEVICE_A, DEVICE_B, DEVICE_C, DEVICE_D, DEVICE_E];
    mocks.refetchConnectedDevices.mockResolvedValue({ data: mocks.devices });
    mocks.flowState.devicePlan = mocks.devices.map((device, index) => ({
      deviceId: device.id,
      targetCellId: `target-${index + 1}`,
    }));
    mocks.flowState.flowNodes = [
      {
        id: "target-1",
        name: "Protocol target",
        type: "measurement",
        content: {
          protocolId: "proto-a",
          protocol: { code: [{ set: [{ label: "a" }] }], name: "Protocol A" },
        },
        isStart: false,
      },
      {
        id: "target-2",
        name: "Command target",
        type: "measurement",
        content: { command: { format: "string", content: "status" } },
        isStart: false,
      },
      // target-3 is deliberately absent from the hydrated flow.
      {
        id: "target-4",
        name: "Bad command",
        type: "measurement",
        content: { command: { format: "string", content: "bad" } },
        isStart: false,
      },
      {
        id: "target-5",
        name: "Missing protocol",
        type: "measurement",
        content: { protocolId: "proto-missing" },
        isStart: false,
      },
    ];
    mocks.executeScanAssignments.mockImplementation((assignments, prefailed) =>
      Promise.resolve({
        successes: assignments.map(({ device }: { device: Device }, index: number) => ({
          device,
          result: { value: index + 1 },
        })),
        failures: prefailed,
      }),
    );
    const { result } = renderHook(() => useMeasurementCapture({}, "target-1"));

    await act(async () => result.current.startScan());

    const [assignments, prefailed] = mocks.executeScanAssignments.mock.calls[0];
    expect(assignments).toEqual([
      {
        device: DEVICE_A,
        command: [{ set: [{ label: "a" }] }],
        protocolId: "proto-a",
        protocolName: "Protocol A",
      },
      { device: DEVICE_B, command: "resolved:status", protocolName: "Command target" },
    ]);
    expect(
      prefailed.map(({ device, error }: { device: Device; error: Error }) => [
        device.id,
        error.message,
      ]),
    ).toEqual([
      ["usb-c", "Dispatch target is not part of this flow"],
      ["usb-d", "invalid inline command"],
      ["usb-e", "Protocol code is unavailable for this dispatch target"],
    ]);

    act(() => result.current.completeWithSuccesses());

    expect(mocks.flowState.setScanResults).toHaveBeenCalledWith(
      [
        {
          device: {
            id: "usb-a",
            name: "Device A",
            family: "multispeq",
            firmwareVersion: "2.311",
          },
          result: { value: 1 },
          protocolId: "proto-a",
          protocolName: "Protocol A",
        },
        {
          device: {
            id: "usb-b",
            name: "Device B",
            family: "minipar",
            firmwareVersion: "1.04",
          },
          result: { value: 2 },
          protocolId: undefined,
          protocolName: "Command target",
        },
      ],
      "target-1",
    );
    expect(mocks.flowState.completeDevicePlan).toHaveBeenCalledOnce();
  });

  it("blocks immediately when no device is connected", async () => {
    mocks.devices = [];
    const { result } = renderHook(() => useMeasurementCapture(CONTENT));

    await act(async () => result.current.startScan());

    expect(mocks.toastError).toHaveBeenCalledWith(
      "measurementFlow:measurementNode.toast.notConnected",
    );
    expect(mocks.refetchConnectedDevices).not.toHaveBeenCalled();
    expect(trackProductEvent).toHaveBeenCalledWith("measurement:scan_block", {
      reason: "no_device",
    });
  });

  it("turns an unexpected scan rejection into the coherent scan error", async () => {
    mocks.executeScanAll.mockRejectedValue(new Error("executor exploded"));
    const { result } = renderHook(() => useMeasurementCapture(CONTENT));

    await act(async () => result.current.startScan());

    expect(mocks.logError).toHaveBeenCalledWith("scan error", { err: "executor exploded" });
    expect(trackProductEvent).toHaveBeenCalledWith(
      "measurement:scan_fail",
      expect.objectContaining({ reason: "scan_error" }),
    );
    expect(mocks.toastError).toHaveBeenCalledWith(
      "measurementFlow:measurementNode.toast.scanError",
    );
  });

  it("does not start a scan after cancellation during the liveness check", async () => {
    const probe = deferred<{ data: Device[] }>();
    mocks.refetchConnectedDevices.mockReturnValueOnce(probe.promise);
    const { result } = renderHook(() => useMeasurementCapture(CONTENT));
    await act(async () => {
      const pending = result.current.startScan();
      result.current.cancelScan();
      probe.resolve({ data: [DEVICE_A] });
      await pending;
    });
    expect(mocks.executeScanAll).not.toHaveBeenCalled();
    expect(mocks.flowState.nextStep).not.toHaveBeenCalled();
  });

  it("ignores an older scan and its pending cancel after the next round starts", async () => {
    const old = deferred<unknown>();
    const cancel = deferred<void>();
    mocks.cancelAll.mockReturnValueOnce(cancel.promise);
    mocks.executeScanAll.mockReturnValueOnce(old.promise).mockResolvedValueOnce({
      successes: [{ device: DEVICE_B, result: { answer: 5 } }],
      failures: [{ device: DEVICE_A, error: new Error("failed") }],
    });
    const { result } = renderHook(() => useMeasurementCapture(CONTENT));
    const first = result.current.startScan();
    await waitFor(() => expect(mocks.executeScanAll).toHaveBeenCalledOnce());
    await act(async () => {
      result.current.cancelScan();
      await result.current.startScan();
      cancel.resolve();
      old.resolve({ successes: [{ device: DEVICE_A, result: { old: true } }], failures: [] });
      await first;
    });
    expect(mocks.resetScan).not.toHaveBeenCalled();
    expect(mocks.flowState.nextStep).not.toHaveBeenCalled();
    act(() => result.current.completeWithSuccesses());
    expect(mocks.flowState.setScanResults.mock.calls[0][0]).toMatchObject([
      { result: { answer: 5 } },
    ]);
  });

  describe("a reply that comes late", () => {
    const DONE = { successes: [{ device: DEVICE_A, result: { value: 1 } }], failures: [] };

    it.each([
      ["another run", { workbookRunId: "run-2" }],
      ["another step", { currentFlowStep: 3 }],
      ["no flow", { workbookRunId: undefined, currentFlowStep: 0 }],
    ])("is dropped when the app is at %s", async (_, moved) => {
      const reply = deferred<unknown>();
      mocks.executeScanAll.mockReturnValueOnce(reply.promise);
      const { result, unmount } = renderHook(() => useMeasurementCapture(CONTENT));
      const scan = result.current.startScan();
      await waitFor(() => expect(mocks.executeScanAll).toHaveBeenCalledOnce());
      unmount();
      Object.assign(mocks.flowState, moved);

      reply.resolve(DONE);
      await scan;

      expect(mocks.flowState.setScanResults).not.toHaveBeenCalled();
      expect(mocks.flowState.nextStep).not.toHaveBeenCalled();
    });

    it("is dropped when an answer has changed since the start", async () => {
      useFlowAnswersStore.setState({ answersHistory: [{ plot: "41" }] });
      const reply = deferred<unknown>();
      mocks.executeScanAll.mockReturnValueOnce(reply.promise);
      const { result, unmount } = renderHook(() => useMeasurementCapture(CONTENT));
      const scan = result.current.startScan();
      await waitFor(() => expect(mocks.executeScanAll).toHaveBeenCalledOnce());
      unmount();
      useFlowAnswersStore.getState().setAnswer(0, "plot", "42");

      reply.resolve(DONE);
      await scan;

      expect(mocks.flowState.setScanResults).not.toHaveBeenCalled();
      expect(mocks.flowState.nextStep).not.toHaveBeenCalled();
    });

    it("says nothing about a failure of a flow that is gone", async () => {
      const reply = deferred<unknown>();
      mocks.executeScanAll.mockReturnValueOnce(reply.promise);
      const { result, unmount } = renderHook(() => useMeasurementCapture(CONTENT));
      const scan = result.current.startScan();
      await waitFor(() => expect(mocks.executeScanAll).toHaveBeenCalledOnce());
      unmount();
      mocks.flowState.workbookRunId = "run-2";

      reply.reject(new Error("unplugged"));
      await scan;

      expect(mocks.toastError).not.toHaveBeenCalled();
    });

    it("does not start the scan of a flow that was left during the liveness check", async () => {
      const probe = deferred<{ data: Device[] }>();
      mocks.refetchConnectedDevices.mockReturnValueOnce(probe.promise);
      const { result, unmount } = renderHook(() => useMeasurementCapture(CONTENT));
      const scan = result.current.startScan();
      unmount();
      mocks.flowState.workbookRunId = undefined;

      probe.resolve({ data: [DEVICE_A] });
      await scan;

      expect(mocks.executeScanAll).not.toHaveBeenCalled();
    });

    it("does not start a scan after a look at an answer during the liveness check", async () => {
      const probe = deferred<{ data: Device[] }>();
      mocks.refetchConnectedDevices.mockReturnValueOnce(probe.promise);
      const { result } = renderHook(() => useMeasurementCapture(CONTENT));
      const scan = result.current.startScan();
      mocks.moveFlow({ currentFlowStep: 0 });
      mocks.moveFlow({ currentFlowStep: 2 });

      probe.resolve({ data: [DEVICE_A] });
      await scan;

      expect(mocks.executeScanAll).not.toHaveBeenCalled();
      expect(mocks.flowListeners.size).toBe(0);
    });

    it("starts a scan that was only paused during the liveness check", async () => {
      const probe = deferred<{ data: Device[] }>();
      mocks.refetchConnectedDevices.mockReturnValueOnce(probe.promise);
      mocks.executeScanAll.mockResolvedValueOnce(DONE);
      const { result, unmount } = renderHook(() => useMeasurementCapture(CONTENT));
      const scan = result.current.startScan();
      unmount();
      mocks.moveFlow({});

      probe.resolve({ data: [DEVICE_A] });
      await scan;

      expect(mocks.flowState.setScanResults).toHaveBeenCalledOnce();
    });

    it("arrives while the same measurement is only paused", async () => {
      const reply = deferred<unknown>();
      mocks.executeScanAll.mockReturnValueOnce(reply.promise);
      const { result, unmount } = renderHook(() => useMeasurementCapture(CONTENT));
      const scan = result.current.startScan();
      await waitFor(() => expect(mocks.executeScanAll).toHaveBeenCalledOnce());
      unmount();

      reply.resolve(DONE);
      await scan;

      expect(mocks.flowState.setScanResults).toHaveBeenCalledOnce();
      expect(mocks.flowState.nextStep).toHaveBeenCalledOnce();
    });
  });

  it("keeps the results when Continue is tapped twice", async () => {
    mocks.executeScanAll.mockResolvedValue({
      successes: [{ device: DEVICE_A, result: { value: 1 } }],
      failures: [{ device: DEVICE_B, error: new Error("failed") }],
    });
    const { result } = renderHook(() => useMeasurementCapture(CONTENT));
    await act(async () => result.current.startScan());

    act(() => {
      result.current.completeWithSuccesses();
      result.current.completeWithSuccesses();
    });

    expect(mocks.flowState.setScanResults).toHaveBeenCalledOnce();
    expect(mocks.flowState.nextStep).toHaveBeenCalledOnce();
  });

  it("asks to reconnect when none of the planned devices is there", async () => {
    mocks.flowState.devicePlan = [{ deviceId: "gone", targetCellId: "target-1" }];
    const { result } = renderHook(() => useMeasurementCapture({}, "target-1"));

    await act(async () => result.current.startScan());

    expect(mocks.toastError).toHaveBeenCalledWith(
      "measurementFlow:measurementNode.toast.deviceDisconnected",
    );
    expect(mocks.flowState.nextStep).not.toHaveBeenCalled();
  });

  it("cancels before resetting when all devices disconnect during a scan", async () => {
    mocks.devices = [];
    mocks.isScanning = true;

    renderHook(() => useMeasurementCapture(CONTENT));

    await waitFor(() => expect(mocks.cancelAll).toHaveBeenCalledOnce());
    expect(mocks.cancelAll.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.resetScan.mock.invocationCallOrder[0],
    );
  });
});
