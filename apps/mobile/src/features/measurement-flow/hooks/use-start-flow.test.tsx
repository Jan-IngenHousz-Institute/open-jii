import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import type { FlowNode } from "~/shared/measurements/flow-node";
import { deferred } from "~/shared/testing/deferred";

import { useStartFlow } from "./use-start-flow";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  requestLocation: vi.fn(),
  showAlert: vi.fn(),
}));

vi.mock("~/features/connection/stores/use-scanner-command-executor-store", () => ({
  useScannerCommandExecutorStore: { getState: () => ({ isExecuting: false }) },
}));
vi.mock("expo-router", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("~/shared/location/measurement-location", () => ({
  requestMeasurementLocationPermission: mocks.requestLocation,
}));
vi.mock("~/shared/ui/AlertDialog", () => ({ showAlert: mocks.showAlert }));
vi.mock("~/shared/i18n", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const flow = () => useMeasurementFlowStore.getState();
const nodes = (id: string) => [{ id, type: "instruction", content: {} }] as unknown as FlowNode[];
const start = { experimentId: "new", experimentLabel: "New trial" };
const load = () => flow().setFlowGraph(nodes("new-node"), [], [], "v2", "w2");

function pause() {
  flow().setFlowGraph(nodes("old-node"), [], [], "v1", "w1");
  flow().setExperimentId("old", "Old trial");
  useFlowAnswersStore.getState().setAnswer(0, "old-node", "14");
}

const press = (text: string) =>
  mocks.showAlert.mock.calls[0]?.[2].find((b) => b.text === text)?.onPress?.();

beforeEach(() => {
  flow().resetFlow();
  useFlowAnswersStore.getState().clearHistory();
  vi.clearAllMocks();
  mocks.requestLocation.mockResolvedValue(undefined);
});

describe("useStartFlow", () => {
  it("asks for location first, then loads the flow and opens it", async () => {
    const prompt = deferred<void>();
    mocks.requestLocation.mockReturnValue(prompt.promise);
    const { result } = renderHook(() => useStartFlow());

    result.current({ ...start, load });
    expect(mocks.requestLocation).toHaveBeenCalledTimes(1);
    expect(flow().experimentId).toBeUndefined();

    await act(async () => {
      prompt.resolve();
      await Promise.resolve();
    });

    expect(flow()).toMatchObject({
      experimentId: "new",
      experimentLabel: "New trial",
      workbookVersionId: "v2",
      currentFlowStep: 0,
    });
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/measurement-flow");
  });

  it("starts once when pressed again while the prompt is open", async () => {
    const prompt = deferred<void>();
    mocks.requestLocation.mockReturnValue(prompt.promise);
    const { result } = renderHook(() => useStartFlow());

    result.current({ ...start, load });
    result.current({ ...start, load });
    await act(async () => {
      prompt.resolve();
      await Promise.resolve();
    });

    expect(mocks.requestLocation).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledTimes(1);
  });

  describe("with a paused flow", () => {
    it("leaves it alone until someone decides", () => {
      pause();
      const { result } = renderHook(() => useStartFlow());

      result.current({ ...start, load });

      expect(mocks.showAlert).toHaveBeenCalledTimes(1);
      expect(mocks.requestLocation).not.toHaveBeenCalled();
      expect(flow().flowNodes[0]?.id).toBe("old-node");
      expect(useFlowAnswersStore.getState().getAnswer(0, "old-node")).toBe("14");
    });

    it("continues it", () => {
      pause();
      const { result } = renderHook(() => useStartFlow());

      result.current({ ...start, load });
      press("measurementFlow:replacePaused.continue");

      expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/measurement-flow");
      expect(flow().experimentId).toBe("old");
    });

    it("replaces it with its answers once discarded", async () => {
      pause();
      const { result } = renderHook(() => useStartFlow());

      result.current({ ...start, load });
      await act(async () => {
        press("measurementFlow:replacePaused.discard");
        await Promise.resolve();
      });

      expect(flow()).toMatchObject({ experimentId: "new", workbookVersionId: "v2" });
      expect(useFlowAnswersStore.getState().answersHistory).toHaveLength(0);
      expect(mocks.push).toHaveBeenCalledTimes(1);
    });
  });
});
