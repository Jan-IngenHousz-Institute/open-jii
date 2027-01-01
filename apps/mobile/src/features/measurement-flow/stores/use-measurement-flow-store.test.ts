import { beforeEach, describe, expect, it } from "vitest";
import type { FlowNode } from "~/shared/measurements/flow-node";

import type { WorkbookCell } from "@repo/api/domains/workbook/workbook-cells.schema";

import { useMeasurementFlowStore } from "./use-measurement-flow-store";

const makeQuestion = (id: string): FlowNode =>
  ({ id, type: "question", name: id, content: { kind: "text" } }) as FlowNode;

const makeInstruction = (id: string): FlowNode =>
  ({ id, type: "instruction", name: id, content: {} }) as FlowNode;

const makeMeasurement = (id: string): FlowNode =>
  ({ id, type: "measurement", name: id, content: {} }) as FlowNode;

const makeAnalysis = (id: string): FlowNode =>
  ({ id, type: "analysis", name: id, content: {} }) as FlowNode;

const makeBranch = (id: string): FlowNode =>
  ({ id, type: "branch", name: id, content: {} }) as FlowNode;

/**
 * Reset the store to its initial state before each test.
 * Zustand stores persist across tests, so we must re-initialize.
 */
function resetStore() {
  useMeasurementFlowStore.setState({
    experimentId: undefined,
    workbookRunId: undefined,
    currentStep: 0,
    flowNodes: [],
    currentFlowStep: 0,
    iterationCount: 0,
    isFlowFinished: false,
    isQuestionsSubmitPending: false,
    scanResults: undefined,
    scanResult: undefined,
    isFromOverview: false,
    overviewReturnStep: undefined,
    cells: [],
    edges: [],
    lastMatchedPath: undefined,
    branchVisitCounts: {},
    branchReturnStack: [],
    devicePlan: undefined,
    consumedNodeIds: [],
    passedNodeIds: [],
    dispatches: {},
  });
}

/** Closes the app and opens it again with what was saved. */
function restartApp() {
  const { partialize, merge } = useMeasurementFlowStore.persist.getOptions();
  const saved: unknown = JSON.parse(
    JSON.stringify(partialize?.(useMeasurementFlowStore.getState())),
  );
  resetStore();
  const fresh = useMeasurementFlowStore.getState();
  useMeasurementFlowStore.setState(merge?.(saved, fresh) ?? fresh);
  return saved;
}

describe("useMeasurementFlowStore", () => {
  beforeEach(() => {
    resetStore();
  });

  describe("initial state", () => {
    it("exposes the correct default values", () => {
      const state = useMeasurementFlowStore.getState();
      expect(state.experimentId).toBeUndefined();
      expect(state.workbookRunId).toBeUndefined();
      expect(state.currentStep).toBe(0);
      expect(state.flowNodes).toEqual([]);
      expect(state.currentFlowStep).toBe(0);
      expect(state.iterationCount).toBe(0);
      expect(state.isFlowFinished).toBe(false);
      expect(state.isQuestionsSubmitPending).toBe(false);
      expect(state.scanResult).toBeUndefined();
      expect(state.isFromOverview).toBe(false);
    });
  });

  describe("simple setters", () => {
    it("setExperimentId starts a fresh workbook run on every picker start", () => {
      useMeasurementFlowStore.getState().setExperimentId("exp-1");
      const first = useMeasurementFlowStore.getState();
      expect(first.experimentId).toBe("exp-1");
      expect(first.workbookRunId).toBeTruthy();
      useMeasurementFlowStore.getState().setExperimentId("exp-1");
      expect(useMeasurementFlowStore.getState().workbookRunId).not.toBe(first.workbookRunId);
      const secondRunId = useMeasurementFlowStore.getState().workbookRunId;
      useMeasurementFlowStore.getState().setExperimentId("exp-2");
      expect(useMeasurementFlowStore.getState().workbookRunId).not.toBe(secondRunId);
    });

    it("setCurrentStep updates currentStep", () => {
      useMeasurementFlowStore.getState().setCurrentStep(3);
      expect(useMeasurementFlowStore.getState().currentStep).toBe(3);
    });

    it("setCurrentFlowStep updates currentFlowStep", () => {
      useMeasurementFlowStore.getState().setCurrentFlowStep(2);
      expect(useMeasurementFlowStore.getState().currentFlowStep).toBe(2);
    });

    it("setScanResult updates scanResult", () => {
      const payload = { foo: "bar" };
      useMeasurementFlowStore.getState().setScanResult(payload);
      expect(useMeasurementFlowStore.getState().scanResult).toBe(payload);
    });

    it("setScanResults stores per-device results and mirrors the first into scanResult", () => {
      const device = { type: "usb", name: "MultispeQ A", id: "usb-a" } as const;
      const results = [
        { device, result: { from: "a" } },
        { device: { ...device, id: "usb-b", name: "MultispeQ B" }, result: { from: "b" } },
      ];
      useMeasurementFlowStore.getState().setScanResults(results);
      const state = useMeasurementFlowStore.getState();
      expect(state.scanResults).toBe(results);
      expect(state.scanResult).toEqual({ from: "a" });
    });

    it("rehydrateFlowNodes replaces flowNodes and touches nothing else", () => {
      const scanResults = [{ result: { spad: 41 } }];
      const stripped = [makeMeasurement("m1"), makeAnalysis("a1")];
      useMeasurementFlowStore.setState({
        flowNodes: stripped,
        currentFlowStep: 1,
        iterationCount: 4,
        scanResults,
        scanResult: { spad: 41 },
        producerCellId: "m1",
        cellOutputs: { a1: { spad_avg: 40.5 } },
        branchReturnStack: [{ landing: 3, step: 1 }],
        branchVisitCounts: { b1: 2 },
        lastMatchedPath: { label: "High N", color: "#22c55e" },
        workbookRunId: "run-17",
      });

      const hydrated = [
        { ...stripped[0], content: { protocolId: "p1", protocol: { code: [{ x: 1 }] } } },
        { ...stripped[1], content: { macroId: "mac1", macro: { code: "print(1)" } } },
      ] as FlowNode[];
      useMeasurementFlowStore.getState().rehydrateFlowNodes(hydrated);

      const state = useMeasurementFlowStore.getState();
      expect(state.flowNodes).toBe(hydrated);
      expect(state.currentFlowStep).toBe(1);
      expect(state.iterationCount).toBe(4);
      expect(state.scanResults).toBe(scanResults);
      expect(state.scanResult).toEqual({ spad: 41 });
      expect(state.producerCellId).toBe("m1");
      expect(state.cellOutputs).toEqual({ a1: { spad_avg: 40.5 } });
      expect(state.branchReturnStack).toEqual([{ landing: 3, step: 1 }]);
      expect(state.branchVisitCounts).toEqual({ b1: 2 });
      expect(state.lastMatchedPath).toEqual({ label: "High N", color: "#22c55e" });
      expect(state.workbookRunId).toBe("run-17");
    });

    it("setFlowNodes resets currentFlowStep to 0", () => {
      const nodes = [makeQuestion("q1"), makeQuestion("q2")];
      useMeasurementFlowStore.setState({ currentFlowStep: 5 });
      useMeasurementFlowStore.getState().setFlowNodes(nodes);
      const state = useMeasurementFlowStore.getState();
      expect(state.flowNodes).toEqual(nodes);
      expect(state.currentFlowStep).toBe(0);
      expect(state.workbookRunId).toBeUndefined();
    });
  });

  describe("nextStep", () => {
    it("returns to the measurement node when isFromOverview is true", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeQuestion("q1"), makeMeasurement("m1"), makeAnalysis("a1")],
        currentFlowStep: 0,
        isFromOverview: true,
      });
      useMeasurementFlowStore.getState().nextStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(1);
      expect(state.isFromOverview).toBe(false);
    });

    it("advances to the next flow step", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeQuestion("q1"), makeQuestion("q2"), makeQuestion("q3")],
        currentFlowStep: 0,
      });
      useMeasurementFlowStore.getState().nextStep();
      expect(useMeasurementFlowStore.getState().currentFlowStep).toBe(1);
    });

    it("starts a new iteration when the flow completes (non-questions-only)", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeQuestion("q1"), makeMeasurement("m1")],
        currentFlowStep: 1,
        iterationCount: 0,
        workbookRunId: "run-1",
      });
      useMeasurementFlowStore.getState().nextStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(0);
      expect(state.iterationCount).toBe(1);
      expect(state.workbookRunId).toBeTruthy();
      expect(state.workbookRunId).not.toBe("run-1");
    });

    it("pauses for review when the questions-only flow completes", () => {
      const flowNodes = [makeQuestion("q1"), makeQuestion("q2")];
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes,
        currentFlowStep: 1,
        iterationCount: 0,
      });
      useMeasurementFlowStore.getState().nextStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.isQuestionsSubmitPending).toBe(true);
      expect(state.currentFlowStep).toBe(flowNodes.length);
    });

    it("pauses for review when a questions+branch flow completes (no data to upload)", () => {
      const flowNodes = [makeQuestion("q1"), makeBranch("b1"), makeQuestion("q2")];
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes,
        currentFlowStep: 2,
        iterationCount: 0,
      });
      useMeasurementFlowStore.getState().nextStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.isQuestionsSubmitPending).toBe(true);
      expect(state.currentFlowStep).toBe(flowNodes.length);
    });

    it("increments currentStep when no experiment is selected", () => {
      useMeasurementFlowStore.setState({ currentStep: 2 });
      useMeasurementFlowStore.getState().nextStep();
      expect(useMeasurementFlowStore.getState().currentStep).toBe(3);
    });

    it("increments currentStep when flow has no nodes", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [],
        currentStep: 2,
      });
      useMeasurementFlowStore.getState().nextStep();
      expect(useMeasurementFlowStore.getState().currentStep).toBe(3);
    });
  });

  describe("previousStep", () => {
    it("returns to the measurement node when isFromOverview is true", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeQuestion("q1"), makeMeasurement("m1")],
        currentFlowStep: 0,
        isFromOverview: true,
      });
      useMeasurementFlowStore.getState().previousStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(1);
      expect(state.isFromOverview).toBe(false);
    });

    it("goes back to the last question from the submit/review screen", () => {
      const flowNodes = [makeQuestion("q1"), makeQuestion("q2")];
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes,
        isQuestionsSubmitPending: true,
      });
      useMeasurementFlowStore.getState().previousStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.isQuestionsSubmitPending).toBe(false);
      expect(state.currentFlowStep).toBe(flowNodes.length - 1);
    });

    it("goes back within the flow when currentFlowStep > 0", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeQuestion("q1"), makeQuestion("q2")],
        currentFlowStep: 1,
      });
      useMeasurementFlowStore.getState().previousStep();
      expect(useMeasurementFlowStore.getState().currentFlowStep).toBe(0);
    });

    it("resets to experiment selection when at first step", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeQuestion("q1")],
        currentFlowStep: 0,
        iterationCount: 3,
        workbookRunId: "run-1",
      });
      useMeasurementFlowStore.getState().previousStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.experimentId).toBeUndefined();
      expect(state.flowNodes).toEqual([]);
      expect(state.currentFlowStep).toBe(0);
      expect(state.iterationCount).toBe(0);
      expect(state.isFlowFinished).toBe(false);
      expect(state.isQuestionsSubmitPending).toBe(false);
      expect(state.workbookRunId).toBeUndefined();
      expect(state.scanResult).toBeUndefined();
      expect(state.scanResults).toBeUndefined();
      expect(state.scanResult).toBeUndefined();
    });

    it("decrements currentStep when no experiment is selected", () => {
      useMeasurementFlowStore.setState({ currentStep: 2 });
      useMeasurementFlowStore.getState().previousStep();
      expect(useMeasurementFlowStore.getState().currentStep).toBe(1);
    });

    it("clamps currentStep at 0 when no experiment is selected", () => {
      useMeasurementFlowStore.setState({ currentStep: 0 });
      useMeasurementFlowStore.getState().previousStep();
      expect(useMeasurementFlowStore.getState().currentStep).toBe(0);
    });
  });

  describe("reset", () => {
    it("clears experimentId, currentStep and isFromOverview", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        currentStep: 5,
        isFromOverview: true,
        workbookRunId: "run-1",
      });
      useMeasurementFlowStore.getState().reset();
      const state = useMeasurementFlowStore.getState();
      expect(state.experimentId).toBeUndefined();
      expect(state.currentStep).toBe(0);
      expect(state.isFromOverview).toBe(false);
      expect(state.workbookRunId).toBeUndefined();
    });
  });

  describe("resetFlow", () => {
    it("fully resets the flow state", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        currentStep: 2,
        flowNodes: [makeQuestion("q1")],
        currentFlowStep: 3,
        iterationCount: 2,
        isFlowFinished: true,
        isQuestionsSubmitPending: true,
        scanResults: [{ result: { foo: "bar" } }],
        scanResult: { foo: "bar" },
        isFromOverview: true,
        workbookRunId: "run-1",
      });
      useMeasurementFlowStore.getState().resetFlow();
      const state = useMeasurementFlowStore.getState();
      expect(state.experimentId).toBeUndefined();
      expect(state.currentStep).toBe(0);
      expect(state.flowNodes).toEqual([]);
      expect(state.currentFlowStep).toBe(0);
      expect(state.iterationCount).toBe(0);
      expect(state.isFlowFinished).toBe(false);
      expect(state.isQuestionsSubmitPending).toBe(false);
      expect(state.scanResult).toBeUndefined();
      expect(state.scanResults).toBeUndefined();
      expect(state.scanResult).toBeUndefined();
      expect(state.isFromOverview).toBe(false);
      expect(state.workbookRunId).toBeUndefined();
    });
  });

  describe("retryCurrentIteration", () => {
    it("resets iteration-scoped state without incrementing iterationCount", () => {
      useMeasurementFlowStore.setState({
        currentFlowStep: 3,
        iterationCount: 2,
        isQuestionsSubmitPending: true,
        scanResults: [{ result: { foo: "bar" } }],
        scanResult: { foo: "bar" },
        workbookRunId: "run-1",
        isFromOverview: true,
      });
      useMeasurementFlowStore.getState().retryCurrentIteration();
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(0);
      expect(state.iterationCount).toBe(2);
      expect(state.isQuestionsSubmitPending).toBe(false);
      expect(state.scanResult).toBeUndefined();
      expect(state.scanResults).toBeUndefined();
      expect(state.workbookRunId).toBe("run-1");
      expect(state.scanResult).toBeUndefined();
      expect(state.isFromOverview).toBe(false);
    });
  });

  describe("finishFlow", () => {
    it("marks the flow as finished and parks the step after the last node", () => {
      const flowNodes = [makeQuestion("q1"), makeQuestion("q2"), makeQuestion("q3")];
      useMeasurementFlowStore.setState({
        flowNodes,
        isQuestionsSubmitPending: true,
        isFromOverview: true,
      });
      useMeasurementFlowStore.getState().finishFlow();
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(flowNodes.length);
      expect(state.isFlowFinished).toBe(true);
      expect(state.isQuestionsSubmitPending).toBe(false);
      expect(state.isFromOverview).toBe(false);
    });
  });

  describe("dismissQuestionsSubmit", () => {
    it("clears the submit-pending flag, resets the flow step and increments iterationCount", () => {
      useMeasurementFlowStore.setState({
        currentFlowStep: 5,
        iterationCount: 1,
        isQuestionsSubmitPending: true,
        scanResults: [{ result: { foo: "bar" } }],
        scanResult: { foo: "bar" },
      });
      useMeasurementFlowStore.getState().dismissQuestionsSubmit();
      const state = useMeasurementFlowStore.getState();
      expect(state.isQuestionsSubmitPending).toBe(false);
      expect(state.currentFlowStep).toBe(0);
      expect(state.iterationCount).toBe(2);
      expect(state.scanResult).toBeUndefined();
      expect(state.scanResults).toBeUndefined();
      expect(state.scanResult).toBeUndefined();
    });
  });

  describe("navigateToQuestionFromOverview", () => {
    it("jumps to the question and marks isFromOverview", () => {
      useMeasurementFlowStore.setState({
        isQuestionsSubmitPending: true,
      });
      useMeasurementFlowStore.getState().navigateToQuestionFromOverview(2);
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(2);
      expect(state.isFromOverview).toBe(true);
      expect(state.isQuestionsSubmitPending).toBe(false);
    });
  });

  describe("passedNodeIds", () => {
    const passed = () => useMeasurementFlowStore.getState().passedNodeIds;

    it("lists each step that gave a result, again when it runs again", () => {
      const { setScanResult, setScanResults } = useMeasurementFlowStore.getState();
      setScanResults([{ result: { value: 1 } }], "m1");
      setScanResult({ value: 2 }, "cmd");
      setScanResults([{ result: { value: 3 } }], "m1");
      expect(passed()).toEqual(["m1", "cmd", "m1"]);
    });

    it("lists nothing without a result or without a step", () => {
      const { setScanResult, setScanResults } = useMeasurementFlowStore.getState();
      setScanResult(undefined, "cmd");
      setScanResults([], "m1");
      setScanResult({ value: 1 });
      expect(passed()).toEqual([]);
    });

    it("lists the questions that were passed without being shown", () => {
      useMeasurementFlowStore.setState({
        flowNodes: [makeQuestion("q1"), makeQuestion("q2"), makeInstruction("i1")],
      });
      useMeasurementFlowStore.getState().setCurrentFlowStep(2);
      expect(passed()).toEqual(["q1", "q2"]);
    });

    it.each([
      ["a new graph", () => useMeasurementFlowStore.getState().setFlowGraph([], [], [])],
      ["new nodes", () => useMeasurementFlowStore.getState().setFlowNodes([])],
      ["a retry", () => useMeasurementFlowStore.getState().retryCurrentIteration()],
    ])("starts again with %s", (_, start) => {
      useMeasurementFlowStore.getState().setScanResult({ value: 1 }, "cmd");
      start();
      expect(passed()).toEqual([]);
    });
  });

  describe("a changed answer after devices ran their own protocols", () => {
    const store = () => useMeasurementFlowStore.getState();
    const step = (id: string) => store().flowNodes.findIndex((n) => n.id === id);
    const currentId = () => store().flowNodes[store().currentFlowStep].id;
    const PLAN = [
      { deviceId: "d0", targetCellId: "A" },
      { deviceId: "d1", targetCellId: "B" },
    ];
    // Both devices run at A, then the flow goes on to the step after it.
    const dispatchAtA = (nodes: FlowNode[]) => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: nodes,
        currentFlowStep: nodes.findIndex((n) => n.id === "dispatch"),
      });
      store().incrementBranchVisit("dispatch");
      store().setDevicePlan(PLAN, ["B"]);
      store().setCurrentFlowStep(step("A"));
      store().setScanResults([{ result: { value: 1 } }], "A");
      store().completeDevicePlan();
      store().nextStep();
    };
    const measure = (id: string) => {
      store().setScanResults([{ result: { value: 2 } }], id);
      store().nextStep();
    };
    const reopen = (id: string) => {
      store().navigateToQuestionFromOverview(step(id));
      store().returnToOverview();
    };

    it.each([
      ["before the skip", "C"],
      ["after the skip", "D"],
    ])("skips the protocol that already ran, opened %s", (_, from) => {
      dispatchAtA([
        makeBranch("dispatch"),
        makeMeasurement("A"),
        makeQuestion("plot"),
        makeBranch("b1"),
        makeMeasurement("C"),
        makeMeasurement("B"),
        makeMeasurement("D"),
      ]);
      store().nextStep();
      store().incrementBranchVisit("b1");
      store().nextStep();
      if (from === "D") measure("C");
      expect(currentId()).toBe(from);

      reopen("plot");
      expect(currentId()).toBe("b1");
      store().nextStep();
      measure("C");
      expect(currentId()).toBe("D");
    });

    it("runs both protocols again when the round itself is repeated", () => {
      dispatchAtA([
        makeBranch("dispatch"),
        makeQuestion("plot"),
        makeMeasurement("A"),
        makeMeasurement("C"),
        makeMeasurement("B"),
      ]);
      reopen("plot");
      expect(currentId()).toBe("A");
      expect(store()).toMatchObject({ devicePlan: PLAN, consumedNodeIds: ["B"] });
    });

    it("forgets the round when the branch that made it decides again", () => {
      dispatchAtA([
        makeQuestion("plot"),
        makeBranch("dispatch"),
        makeMeasurement("A"),
        makeMeasurement("C"),
        makeMeasurement("B"),
      ]);
      reopen("plot");
      expect(currentId()).toBe("dispatch");
      expect(store()).toMatchObject({ devicePlan: undefined, consumedNodeIds: [] });
    });

    describe("when a macro used the round", () => {
      const measureAndAccept = () => {
        dispatchAtA([
          makeBranch("dispatch"),
          makeMeasurement("A"),
          makeMeasurement("B"),
          makeQuestion("plot"),
          makeAnalysis("macro"),
          makeBranch("dispatch2"),
          makeMeasurement("C"),
          makeMeasurement("D"),
        ]);
        expect(currentId()).toBe("plot");
        store().nextStep();
        store().setCellOutput("macro", { ratio: 1 });
        store().nextStep();
      };

      it("gives the round its own plan, also after another round was planned", () => {
        measureAndAccept();
        store().incrementBranchVisit("dispatch2");
        store().setDevicePlan([{ deviceId: "d0", targetCellId: "C" }], []);
        store().setCurrentFlowStep(step("C"));
        reopen("plot");
        expect(currentId()).toBe("A");
        expect(store()).toMatchObject({
          devicePlan: PLAN,
          consumedNodeIds: ["B"],
          cellOutputs: {},
        });
      });

      it.each([false, true])(
        "repeats the right round when two branches send devices to A (restart: %s)",
        (restart) => {
          measureAndAccept();
          // Another branch jumps back to A, with only the first device this time.
          store().incrementBranchVisit("dispatch2");
          store().setDevicePlan([PLAN[0]], []);
          store().setCurrentFlowStep(step("A"));
          if (restart) restartApp();
          reopen("plot");
          expect(currentId()).toBe(restart ? "dispatch" : "A");
          expect(store().devicePlan).toEqual(restart ? undefined : PLAN);
          expect(store().consumedNodeIds).toEqual(restart ? [] : ["B"]);
        },
      );

      it("keeps the first plan when the same branch chooses differently on its next visit", () => {
        measureAndAccept();
        store().incrementBranchVisit("dispatch2");
        store().setCurrentFlowStep(step("dispatch"));
        store().incrementBranchVisit("dispatch");
        store().setDevicePlan([PLAN[0]], []);
        store().setCurrentFlowStep(step("A"));
        reopen("plot");
        expect(currentId()).toBe("A");
        expect(store().devicePlan).toEqual(PLAN);
        expect(store().consumedNodeIds).toEqual(["B"]);
      });

      it.each([false, true])(
        "restores the original assignment after another round finished at A (restart: %s)",
        (restart) => {
          dispatchAtA([
            makeBranch("dispatch"),
            makeMeasurement("A"),
            makeMeasurement("B"),
            makeBranch("gate"),
            makeQuestion("plot"),
            makeAnalysis("macro"),
            makeBranch("dispatch2"),
            makeMeasurement("C"),
            makeMeasurement("D"),
          ]);
          store().incrementBranchVisit("gate");
          store().setCurrentFlowStep(step("plot"));
          store().nextStep();
          store().setCellOutput("macro", { ratio: 1 });
          store().nextStep();
          store().incrementBranchVisit("dispatch2");
          store().setDevicePlan([PLAN[0], { deviceId: "d1", targetCellId: "C" }], ["C"]);
          store().setCurrentFlowStep(step("A"));
          store().setScanResults([{ result: { value: 2 } }], "A");
          store().completeDevicePlan();
          store().nextStep();
          measure("B");
          store().incrementBranchVisit("gate");
          store().setCurrentFlowStep(step("D"));
          if (restart) restartApp();
          reopen("plot");
          expect(currentId()).toBe(restart ? "dispatch" : "A");
          expect(store().devicePlan).toEqual(restart ? undefined : PLAN);
          expect(store().consumedNodeIds).toEqual(restart ? [] : ["B"]);
        },
      );

      it("lets the branch plan the round again after a restart", () => {
        measureAndAccept();
        store().incrementBranchVisit("dispatch2");
        store().nextStep();
        expect(restartApp()).toMatchObject({
          dispatches: { 1: { branchTurn: 0, consumedNodeIds: ["B"] } },
        });
        reopen("plot");
        expect(currentId()).toBe("dispatch");
        expect(store()).toMatchObject({
          devicePlan: undefined,
          cellOutputs: {},
          passedNodeIds: [],
        });
      });

      it("does not save which device ran which protocol", () => {
        measureAndAccept();
        expect(JSON.stringify(restartApp())).not.toContain("d0");
      });
    });
  });

  describe("a changed answer in a workbook with branches", () => {
    const store = () => useMeasurementFlowStore.getState();
    const step = (id: string) => store().flowNodes.findIndex((n) => n.id === id);
    const currentId = () => store().flowNodes[store().currentFlowStep].id;
    const branchOn = (id: string, sourceCellId: string) =>
      ({
        id,
        type: "branch",
        paths: [{ id: "p", label: "", color: "", conditions: [{ id: "c", sourceCellId }] }],
      }) as unknown as WorkbookCell;
    const start = (nodes: FlowNode[], cells: WorkbookCell[] = []) => {
      store().setExperimentId("exp-1");
      store().setFlowGraph(nodes, [], cells);
    };
    const measure = (value: number) => {
      store().setScanResults([{ result: { value } }], currentId());
      store().nextStep();
    };
    const accept = (output: unknown) => {
      store().setCellOutput(currentId(), output);
      store().nextStep();
    };
    const branchTo = (id: string) => {
      store().incrementBranchVisit(currentId());
      store().setCurrentFlowStep(step(id));
    };
    const changeAnswer = () => {
      store().navigateToQuestionFromOverview(step("plot"));
      store().returnToOverview();
    };

    it.each([
      ["in one go", () => undefined],
      ["after a restart", restartApp],
    ])("goes back to the measurement that fed the macro in a loop, %s", (_, pause) => {
      start([
        makeMeasurement("A"),
        makeBranch("isRepeated"),
        makeMeasurement("B"),
        makeBranch("repeat"),
        makeQuestion("plot"),
        makeAnalysis("macro"),
        makeMeasurement("C"),
      ]);
      measure(1);
      branchTo("B");
      measure(2);
      branchTo("A");
      measure(3);
      branchTo("plot");
      store().nextStep();
      accept({ ratio: 3 });
      pause();
      changeAnswer();
      expect(currentId()).toBe("A");
      expect(store()).toMatchObject({
        passedNodeIds: ["A", "isRepeated", "B", "repeat"],
        cellOutputs: {},
        scanResult: undefined,
      });
    });

    it("goes back to a branch that a later pass jumped over", () => {
      start([
        makeBranch("first"),
        makeQuestion("plot"),
        makeBranch("byPlot"),
        makeMeasurement("A"),
        makeMeasurement("B"),
      ]);
      branchTo("plot");
      store().nextStep();
      branchTo("first");
      branchTo("B");
      changeAnswer();
      expect(currentId()).toBe("byPlot");
    });

    describe("when another measurement came after the branch", () => {
      const nodes = [
        makeMeasurement("A"),
        makeAnalysis("macro"),
        makeQuestion("plot"),
        makeBranch("decide"),
        makeMeasurement("B"),
        makeMeasurement("C"),
      ];
      const measureToC = (source: string) => {
        start(nodes, [branchOn("decide", source)]);
        measure(1);
        accept({ ratio: 1 });
        store().nextStep();
        branchTo("B");
        measure(2);
        expect(currentId()).toBe("C");
      };

      it("measures again what the branch decides on, because only the last reading is saved", () => {
        measureToC("A");
        changeAnswer();
        expect(currentId()).toBe("A");
      });

      it.each(["macro", "plot"])("goes back to the branch when it decides on the %s", (source) => {
        measureToC(source);
        changeAnswer();
        expect(currentId()).toBe("decide");
        expect(store()).toMatchObject({ cellOutputs: { macro: { ratio: 1 } } });
      });
    });
  });

  describe("returnToOverview", () => {
    it("returns to the measurement node in a normal flow", () => {
      useMeasurementFlowStore.setState({
        flowNodes: [makeQuestion("q1"), makeMeasurement("m1"), makeAnalysis("a1")],
        currentFlowStep: 0,
        isFromOverview: true,
      });
      useMeasurementFlowStore.getState().returnToOverview();
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(1);
      expect(state.isFromOverview).toBe(false);
      expect(state.isQuestionsSubmitPending).toBe(false);
    });

    it("returns to the submit/review screen in a questions-only flow (questions + instructions)", () => {
      useMeasurementFlowStore.setState({
        flowNodes: [makeQuestion("q1"), makeQuestion("q2"), makeInstruction("i1")],
        currentFlowStep: 0,
        isFromOverview: true,
      });
      useMeasurementFlowStore.getState().returnToOverview();
      const state = useMeasurementFlowStore.getState();
      expect(state.isQuestionsSubmitPending).toBe(true);
      expect(state.isFromOverview).toBe(false);
    });

    it("returns to the submit/review screen when the flow is questions-only (no instructions)", () => {
      useMeasurementFlowStore.setState({
        flowNodes: [makeQuestion("q1"), makeQuestion("q2")],
        currentFlowStep: 0,
        isFromOverview: true,
      });
      useMeasurementFlowStore.getState().returnToOverview();
      expect(useMeasurementFlowStore.getState().isQuestionsSubmitPending).toBe(true);
    });
  });

  describe("branch state", () => {
    it("setFlowGraph sets nodes/edges/cells and resets branch + step state", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        workbookRunId: "run-1",
        currentFlowStep: 5,
        branchVisitCounts: { b1: 3 },
        lastMatchedPath: { label: "old", color: "#000" },
        branchReturnStack: [{ landing: 5, step: 2 }],
      });
      const nodes = [makeQuestion("q1")];
      const edges = [{ id: "e1", source: "q1", target: "q2" }];
      const cells = [
        {
          id: "q1",
          type: "question",
          isCollapsed: false,
          name: "q1",
          question: { kind: "number", text: "q1", required: false },
          isAnswered: false,
        },
      ] as never;

      useMeasurementFlowStore.getState().setFlowGraph(nodes, edges, cells, "version-1");

      const state = useMeasurementFlowStore.getState();
      expect(state.flowNodes).toEqual(nodes);
      expect(state.edges).toEqual(edges);
      expect(state.cells).toEqual(cells);
      expect(state.workbookVersionId).toBe("version-1");
      expect(state.workbookRunId).toBe("run-1");
      expect(state.currentFlowStep).toBe(0);
      expect(state.branchVisitCounts).toEqual({});
      expect(state.lastMatchedPath).toBeUndefined();
      expect(state.branchReturnStack).toEqual([]);
    });

    it("setFlowGraph does not mint a run while preloading the picker", () => {
      useMeasurementFlowStore.getState().setFlowGraph([makeQuestion("q1")], [], [], "version-1");
      expect(useMeasurementFlowStore.getState().workbookRunId).toBeUndefined();
    });

    it("incrementBranchVisit accumulates per node id", () => {
      const { incrementBranchVisit } = useMeasurementFlowStore.getState();
      incrementBranchVisit("b1");
      incrementBranchVisit("b1");
      incrementBranchVisit("b2");
      expect(useMeasurementFlowStore.getState().branchVisitCounts).toEqual({ b1: 2, b2: 1 });
    });

    it("setLastMatchedPath sets and clears the chip", () => {
      useMeasurementFlowStore.getState().setLastMatchedPath({ label: "A", color: "#f00" });
      expect(useMeasurementFlowStore.getState().lastMatchedPath).toEqual({
        label: "A",
        color: "#f00",
      });
      useMeasurementFlowStore.getState().setLastMatchedPath(undefined);
      expect(useMeasurementFlowStore.getState().lastMatchedPath).toBeUndefined();
    });

    it("setFlowNodes clears branch state (legacy path)", () => {
      useMeasurementFlowStore.setState({
        cells: [{ id: "x" }] as never,
        edges: [{ id: "e1", source: "x", target: "y" }],
        branchVisitCounts: { b1: 1 },
        lastMatchedPath: { label: "x", color: "#000" },
        branchReturnStack: [{ landing: 4, step: 1 }],
      });
      useMeasurementFlowStore.getState().setFlowNodes([makeQuestion("q1")]);
      const state = useMeasurementFlowStore.getState();
      expect(state.cells).toEqual([]);
      expect(state.edges).toEqual([]);
      expect(state.branchVisitCounts).toEqual({});
      expect(state.lastMatchedPath).toBeUndefined();
      expect(state.branchReturnStack).toEqual([]);
    });

    it.each(["retryCurrentIteration", "resetFlow", "dismissQuestionsSubmit"] as const)(
      "%s clears branch visit counts, matched path and return stack",
      (action) => {
        useMeasurementFlowStore.setState({
          branchVisitCounts: { b1: 4 },
          lastMatchedPath: { label: "x", color: "#000" },
          branchReturnStack: [{ landing: 3, step: 0 }],
        });
        useMeasurementFlowStore.getState()[action]();
        const state = useMeasurementFlowStore.getState();
        expect(state.branchVisitCounts).toEqual({});
        expect(state.lastMatchedPath).toBeUndefined();
        expect(state.branchReturnStack).toEqual([]);
      },
    );

    it("nextStep clears branch state when an iteration wraps", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeQuestion("q1"), makeMeasurement("m1")],
        currentFlowStep: 1,
        branchVisitCounts: { b1: 2 },
        lastMatchedPath: { label: "x", color: "#000" },
        branchReturnStack: [{ landing: 1, step: 0 }],
      });
      useMeasurementFlowStore.getState().nextStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(0);
      expect(state.iterationCount).toBe(1);
      expect(state.branchVisitCounts).toEqual({});
      expect(state.lastMatchedPath).toBeUndefined();
      expect(state.branchReturnStack).toEqual([]);
    });
  });

  describe("device dispatch plan", () => {
    const plan = [
      { deviceId: "usb-1", targetCellId: "m1" },
      { deviceId: "usb-2", targetCellId: "m2" },
    ];

    it("setDevicePlan stores the plan with its consumed targets", () => {
      useMeasurementFlowStore.getState().setDevicePlan(plan, ["m2"]);
      const state = useMeasurementFlowStore.getState();
      expect(state.devicePlan).toEqual(plan);
      expect(state.consumedNodeIds).toEqual(["m2"]);
    });

    it("setDevicePlan(undefined) deactivates dispatch entirely", () => {
      useMeasurementFlowStore.getState().setDevicePlan(plan, ["m2"]);
      useMeasurementFlowStore.getState().setDevicePlan(undefined, []);
      const state = useMeasurementFlowStore.getState();
      expect(state.devicePlan).toBeUndefined();
      expect(state.consumedNodeIds).toEqual([]);
    });

    it("completeDevicePlan drops the plan but keeps consumed ids for skip-once", () => {
      useMeasurementFlowStore.getState().setDevicePlan(plan, ["m2"]);
      useMeasurementFlowStore.getState().completeDevicePlan();
      const state = useMeasurementFlowStore.getState();
      expect(state.devicePlan).toBeUndefined();
      expect(state.consumedNodeIds).toEqual(["m2"]);
    });

    it("nextStep skips a consumed target once, then removes it", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeMeasurement("m1"), makeMeasurement("m2"), makeQuestion("q1")],
        currentFlowStep: 0,
        consumedNodeIds: ["m2"],
      });
      useMeasurementFlowStore.getState().nextStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(2);
      expect(state.consumedNodeIds).toEqual([]);
    });

    it.each(["retryCurrentIteration", "resetFlow"] as const)(
      "%s clears the plan and consumed targets",
      (action) => {
        useMeasurementFlowStore.getState().setDevicePlan(plan, ["m2"]);
        useMeasurementFlowStore.getState()[action]();
        const state = useMeasurementFlowStore.getState();
        expect(state.devicePlan).toBeUndefined();
        expect(state.consumedNodeIds).toEqual([]);
      },
    );
  });

  describe("branch back navigation", () => {
    it("recordBranchJump pushes the step before a sequentially-reached branch", () => {
      // User was on q1 (index 1) before the branch at index 2 jumped to 5.
      useMeasurementFlowStore.setState({ currentFlowStep: 2 });
      useMeasurementFlowStore.getState().recordBranchJump(5);
      expect(useMeasurementFlowStore.getState().branchReturnStack).toEqual([
        { landing: 5, step: 1 },
      ]);
    });

    it("recordBranchJump inherits the return target for a chained branch", () => {
      // Branch at 2 jumped to branch at 5 (return step 1); 5 then jumps to 8.
      useMeasurementFlowStore.setState({
        currentFlowStep: 5,
        branchReturnStack: [{ landing: 5, step: 1 }],
      });
      useMeasurementFlowStore.getState().recordBranchJump(8);
      expect(useMeasurementFlowStore.getState().branchReturnStack).toEqual([
        { landing: 8, step: 1 },
      ]);
    });

    it("previousStep unwinds a branch jump instead of stepping into a skipped node", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeQuestion("q1"), makeBranch("b1"), makeQuestion("q2"), makeQuestion("q3")],
        currentFlowStep: 3,
        branchReturnStack: [{ landing: 3, step: 0 }],
      });
      useMeasurementFlowStore.getState().previousStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(0);
      expect(state.branchReturnStack).toEqual([]);
    });

    it("previousStep steps linearly when the current node is not a branch landing", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeQuestion("q1"), makeBranch("b1"), makeQuestion("q2"), makeQuestion("q3")],
        currentFlowStep: 3,
        // Landing was index 2; the user has since advanced to 3.
        branchReturnStack: [{ landing: 2, step: 0 }],
      });
      useMeasurementFlowStore.getState().previousStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.currentFlowStep).toBe(2);
      expect(state.branchReturnStack).toEqual([{ landing: 2, step: 0 }]);
    });

    it("exits the flow when a branch jumped from before the flow start", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeBranch("b1"), makeQuestion("q1"), makeQuestion("q2")],
        currentFlowStep: 2,
        branchReturnStack: [{ landing: 2, step: -1 }],
      });
      useMeasurementFlowStore.getState().previousStep();
      const state = useMeasurementFlowStore.getState();
      expect(state.experimentId).toBeUndefined();
      expect(state.flowNodes).toEqual([]);
      expect(state.branchReturnStack).toEqual([]);
    });

    it("steps linearly back from a loop-back target when no return was recorded", () => {
      useMeasurementFlowStore.setState({
        experimentId: "exp-1",
        flowNodes: [makeQuestion("q1"), makeMeasurement("m1"), makeBranch("b1")],
        currentFlowStep: 1, // looped back here; no branchReturnStack entry
        branchReturnStack: [],
      });
      useMeasurementFlowStore.getState().previousStep();
      expect(useMeasurementFlowStore.getState().currentFlowStep).toBe(0);
    });
  });
});
