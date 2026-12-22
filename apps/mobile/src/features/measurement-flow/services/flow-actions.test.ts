import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FlowNode } from "~/shared/measurements/flow-node";

import { advanceFromQuestion, openAnswer, teardownFlow } from "./flow-actions";

const mockNextStep = vi.fn();
const mockSetCurrentFlowStep = vi.fn();
const mockReturnToOverview = vi.fn();
const mockNavigateToQuestion = vi.fn();
const mockResetFlow = vi.fn();
const mockClearHistory = vi.fn();
const mockSetSelectedExperimentId = vi.fn();

const mockFlowAnswersState = {
  clearHistory: mockClearHistory,
  answersHistory: [] as Record<string, string>[],
  autoincrementSettings: {} as Record<string, boolean>,
  rememberAnswerSettings: {} as Record<string, boolean>,
};

const mockFlowStore = {
  iterationCount: 0,
  currentFlowStep: 0,
  nextStep: mockNextStep,
  flowNodes: [] as FlowNode[],
  setCurrentFlowStep: mockSetCurrentFlowStep,
  isFromOverview: false,
  returnToOverview: mockReturnToOverview,
  navigateToQuestionFromOverview: mockNavigateToQuestion,
  resetFlow: mockResetFlow,
};

vi.mock("~/features/measurement-flow/stores/use-flow-answers-store", () => ({
  useFlowAnswersStore: { getState: () => mockFlowAnswersState },
}));

vi.mock("~/features/measurement-flow/stores/use-measurement-flow-store", () => ({
  useMeasurementFlowStore: { getState: () => mockFlowStore },
}));

vi.mock("~/features/experiments/stores/use-experiment-selection-store", () => ({
  useExperimentSelectionStore: {
    getState: () => ({ setSelectedExperimentId: mockSetSelectedExperimentId }),
  },
}));

const mockScanner = { isExecuting: false, cancelAll: vi.fn(() => Promise.resolve()) };
vi.mock("~/features/connection/stores/use-scanner-command-executor-store", () => ({
  useScannerCommandExecutorStore: { getState: () => mockScanner },
}));

const makeQuestion = (id: string): FlowNode =>
  ({ id, type: "question", name: id, content: { kind: "text" } }) as FlowNode;

describe("advanceFromQuestion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFlowAnswersState.answersHistory = [];
    mockFlowAnswersState.autoincrementSettings = {};
    mockFlowAnswersState.rememberAnswerSettings = {};
    mockFlowStore.isFromOverview = false;
    mockFlowStore.flowNodes = [makeQuestion("q1"), makeQuestion("q2")];
    mockFlowStore.currentFlowStep = 0;
    mockFlowStore.iterationCount = 0;
  });

  it("moves to the next mandatory step", () => {
    advanceFromQuestion();
    expect(mockSetCurrentFlowStep).toHaveBeenCalledWith(1);
  });

  it("calls nextStep when no mandatory steps remain", () => {
    mockFlowStore.flowNodes = [makeQuestion("q1")];
    advanceFromQuestion();
    expect(mockNextStep).toHaveBeenCalled();
  });

  it("calls returnToOverview and skips normal advance when isFromOverview is true", () => {
    mockFlowStore.isFromOverview = true;
    advanceFromQuestion();
    expect(mockReturnToOverview).toHaveBeenCalled();
    expect(mockSetCurrentFlowStep).not.toHaveBeenCalled();
    expect(mockNextStep).not.toHaveBeenCalled();
  });
});

describe("teardownFlow", () => {
  it("resets the flow, the answer history, and the experiment selection", () => {
    vi.clearAllMocks();
    teardownFlow();
    expect(mockResetFlow).toHaveBeenCalled();
    expect(mockClearHistory).toHaveBeenCalled();
    expect(mockSetSelectedExperimentId).toHaveBeenCalledWith(undefined);
  });
});

describe("openAnswer", () => {
  it.each([
    [true, 1],
    [false, 0],
  ])("opens the question; while a device measures (%s) it cancels the scan", (runs, cancels) => {
    vi.clearAllMocks();
    mockScanner.isExecuting = runs;
    openAnswer(1);
    expect(mockNavigateToQuestion).toHaveBeenCalledWith(1);
    expect(mockScanner.cancelAll).toHaveBeenCalledTimes(cancels);
  });
});

describe("teardownFlow while a device measures", () => {
  it("cancels the scan, and leaves an idle device alone", () => {
    vi.clearAllMocks();
    mockScanner.isExecuting = false;
    teardownFlow();
    expect(mockScanner.cancelAll).not.toHaveBeenCalled();

    mockScanner.isExecuting = true;
    teardownFlow();
    expect(mockScanner.cancelAll).toHaveBeenCalledOnce();
  });
});

describe("teardownFlow snapshots", () => {
  it("clears the flow's persisted snapshots", async () => {
    const { useFlowSnapshotsStore } = await import(
      "~/features/measurement-flow/stores/use-flow-snapshots-store"
    );
    useFlowSnapshotsStore
      .getState()
      .setSnapshots("version-17", { protocols: {}, macros: { m1: { code: "print(1)" } } });

    teardownFlow();

    expect(useFlowSnapshotsStore.getState().workbookVersionId).toBeUndefined();
    expect(useFlowSnapshotsStore.getState().entitySnapshots).toBeUndefined();
  });
});
