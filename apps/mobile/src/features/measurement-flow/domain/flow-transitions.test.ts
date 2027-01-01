import { describe, expect, it } from "vitest";
import type { FlowNode } from "~/shared/measurements/flow-node";

import type { FlowState } from "./flow-transitions";
import {
  flowMode,
  initialFlowState,
  navigateToQuestionFromOverviewState,
  nextStepState,
  previousStepState,
  returnToOverviewState,
} from "./flow-transitions";

// Edge transitions the store suite doesn't reach, plus the flowMode table.
// The bulk of the transition behavior is covered through the store wrapper
// in ../stores/use-measurement-flow-store.test.ts.

const makeQuestion = (id: string): FlowNode =>
  ({ id, type: "question", name: id, content: { kind: "text" } }) as FlowNode;

const makeMeasurement = (id: string): FlowNode =>
  ({ id, type: "measurement", name: id, content: { params: {}, protocolId: "p" } }) as FlowNode;

const makeMacro = (id: string): FlowNode =>
  ({ id, type: "analysis", name: id, content: { params: {}, macroId: id } }) as FlowNode;

const inFlow = (overrides: Partial<FlowState> = {}): FlowState => ({
  ...initialFlowState,
  experimentId: "exp-1",
  flowNodes: [makeQuestion("q1"), makeMeasurement("m1")],
  ...overrides,
});

describe("flowMode", () => {
  it.each([
    ["preFlow", initialFlowState],
    ["inFlow", inFlow()],
    ["overviewDetour", inFlow({ isFromOverview: true })],
    ["reviewPending", inFlow({ isQuestionsSubmitPending: true })],
    ["finished", inFlow({ isFlowFinished: true, currentFlowStep: 2 })],
  ] as const)("%s", (expected, state) => {
    expect(flowMode(state)).toBe(expected);
  });

  it("overviewDetour wins over finished/reviewPending (mirrors transition branch order)", () => {
    expect(
      flowMode(
        inFlow({ isFromOverview: true, isFlowFinished: true, isQuestionsSubmitPending: true }),
      ),
    ).toBe("overviewDetour");
  });
});

describe("edge transitions", () => {
  it("previousStep after finishFlow walks back from the parked step", () => {
    const state = inFlow({ currentFlowStep: 2, isFlowFinished: true });
    expect(previousStepState(state)).toEqual({ currentFlowStep: 1 });
  });

  it("nextStep while finished still wraps the iteration", () => {
    const state = inFlow({ currentFlowStep: 2, isFlowFinished: true, iterationCount: 3 });
    expect(nextStepState(state)).toEqual({
      currentFlowStep: 0,
      iterationCount: 4,
      branchVisitCounts: {},
      lastMatchedPath: undefined,
      branchReturnStack: [],
      devicePlan: undefined,
      consumedNodeIds: [],
      dispatches: {},
      passedNodeIds: [],
    });
  });

  it("nextStep skips consumed dispatch targets exactly once", () => {
    const state = inFlow({
      flowNodes: [makeMeasurement("m1"), makeMeasurement("m2"), makeQuestion("q1")],
      currentFlowStep: 0,
      consumedNodeIds: ["m2"],
    });
    expect(nextStepState(state)).toEqual({ currentFlowStep: 2, consumedNodeIds: [] });
  });

  it("nextStep wraps the iteration when only consumed targets remain", () => {
    const state = inFlow({
      flowNodes: [makeQuestion("q1"), makeMeasurement("m1"), makeMeasurement("m2")],
      currentFlowStep: 1,
      iterationCount: 1,
      consumedNodeIds: ["m2"],
    });
    expect(nextStepState(state)).toMatchObject({
      currentFlowStep: 0,
      iterationCount: 2,
      consumedNodeIds: [],
      devicePlan: undefined,
    });
  });

  it("nextStep leaves unrelated consumed ids for a later skip", () => {
    const state = inFlow({
      flowNodes: [makeMeasurement("m1"), makeQuestion("q1"), makeMeasurement("m2")],
      currentFlowStep: 0,
      consumedNodeIds: ["m2"],
    });
    expect(nextStepState(state)).toEqual({ currentFlowStep: 1 });
  });

  it("previousStep from step 0 abandons the flow but leaves isFromOverview untouched", () => {
    const result = previousStepState(inFlow({ currentFlowStep: 0 }));
    expect(result.experimentId).toBeUndefined();
    expect(result.flowNodes).toEqual([]);
    expect("isFromOverview" in result).toBe(false);
  });
});

describe("the way back from an answer that was opened from the overview", () => {
  const branch = (id: string): FlowNode =>
    ({ id, type: "branch", name: id, content: {} }) as FlowNode;
  // q1 decides at b1: either q2, b2 and m1, or m2 followed by m3.
  const flowNodes = [
    makeQuestion("q1"),
    branch("b1"),
    makeQuestion("q2"),
    branch("b2"),
    makeMeasurement("m1"),
    makeMeasurement("m2"),
    makeMeasurement("m3"),
  ];
  const detour = (from: string, question: string, visited: string[]) => {
    const step = (id: string) => flowNodes.findIndex((n) => n.id === id);
    const state = inFlow({
      flowNodes,
      currentFlowStep: step(from),
      branchVisitCounts: Object.fromEntries(visited.map((id) => [id, 1])),
      passedNodeIds: visited,
      devicePlan: [{ deviceId: "a", targetCellId: from }],
    });
    return { ...state, ...navigateToQuestionFromOverviewState(state, step(question)) };
  };

  it.each([
    ["returnToOverview", returnToOverviewState],
    ["nextStep", nextStepState],
    ["previousStep", previousStepState],
  ])("%s goes to the branch that has to decide again", (_, back) => {
    const state = detour("m2", "q1", ["b1"]);
    expect(back(state)).toMatchObject({ currentFlowStep: 1, isFromOverview: false });
  });

  it("returns to the step it came from when no branch lies in between", () => {
    const state = {
      ...inFlow({
        flowNodes: [makeQuestion("q1"), makeMeasurement("m1"), makeMeasurement("m2")],
        currentFlowStep: 2,
        devicePlan: [{ deviceId: "a", targetCellId: "m2" }],
      }),
    };
    const open = { ...state, ...navigateToQuestionFromOverviewState(state, 0) };
    const back = { ...open, ...returnToOverviewState(open) };
    expect(back).toMatchObject({ currentFlowStep: 2, isFromOverview: false });
    expect(back.devicePlan).toEqual(state.devicePlan);
  });

  it("leaves out a branch on a path that was not taken", () => {
    expect(returnToOverviewState(detour("m2", "q2", ["b1"]))).toMatchObject({
      currentFlowStep: 5,
    });
  });

  it("goes to the first measurement for a flow that an older version paused", () => {
    const state = inFlow({ flowNodes, isFromOverview: true, branchVisitCounts: { b1: 1 } });
    expect(returnToOverviewState(state)).toMatchObject({ currentFlowStep: 1 });
    expect(returnToOverviewState({ ...state, branchVisitCounts: {} })).toMatchObject({
      currentFlowStep: 4,
    });
  });

  it("goes back to the review of a flow with questions only", () => {
    const state = inFlow({
      flowNodes: [makeQuestion("q1"), makeQuestion("q2")],
      currentFlowStep: 2,
      isQuestionsSubmitPending: true,
    });
    const open = { ...state, ...navigateToQuestionFromOverviewState(state, 0) };
    for (const back of [returnToOverviewState, nextStepState, previousStepState])
      expect(back(open)).toMatchObject({ isQuestionsSubmitPending: true, isFromOverview: false });
  });

  describe("when a step in between has used the answer", () => {
    // The person is at the last step and opens the answer to the first question.
    const opened = (nodes: FlowNode[], used: Partial<FlowState>) => {
      const state = inFlow({
        flowNodes: nodes,
        currentFlowStep: nodes.length - 1,
        devicePlan: [{ deviceId: "a", targetCellId: "mB" }],
        consumedNodeIds: ["mC"],
        ...used,
      });
      return {
        ...state,
        ...navigateToQuestionFromOverviewState(
          state,
          nodes.findIndex((n) => n.id === "plot"),
        ),
      };
    };
    const scan = (id: string, ...after: string[]): Partial<FlowState> => ({
      passedNodeIds: [id, ...after],
      producerCellId: id,
      scanResult: { value: 1 },
      scanResults: [{ result: { value: 1 } }],
    });
    const NO_SCAN = { producerCellId: undefined, scanResult: undefined, scanResults: undefined };
    const plot = makeQuestion("plot");
    const [mA, mB] = [makeMeasurement("mA"), makeMeasurement("mB")];

    it.each([
      ["returnToOverview", returnToOverviewState],
      ["nextStep", nextStepState],
      ["previousStep", previousStepState],
    ])("%s goes to the measurement and drops its result", (_, back) => {
      const state = opened([plot, mA, branch("b1"), mB], {
        ...scan("mA", "b1"),
        branchVisitCounts: { b1: 1 },
        lastMatchedPath: { label: "Long", color: "#000" },
        cellOutputs: { mA: { value: 1 } },
      });
      expect(back(state)).toMatchObject({
        currentFlowStep: 1,
        isFromOverview: false,
        ...NO_SCAN,
        passedNodeIds: [],
        branchVisitCounts: {},
        lastMatchedPath: undefined,
        cellOutputs: {},
        devicePlan: undefined,
        consumedNodeIds: [],
      });
    });

    it("goes to the branch when the measurement after it was not taken", () => {
      const state = opened([plot, branch("b1"), mA, mB], { passedNodeIds: ["b1"] });
      expect(returnToOverviewState(state)).toMatchObject({
        currentFlowStep: 1,
        devicePlan: undefined,
        consumedNodeIds: [],
      });
    });

    it("leaves out a measurement that was not taken", () => {
      expect(returnToOverviewState(opened([plot, mA, mB], {}))).toMatchObject({
        currentFlowStep: 2,
      });
    });

    describe("when that step is a macro", () => {
      const before = { ...scan("mA"), cellOutputs: { mA: { value: 1 }, macro: { spad: 40 } } };
      const nodes = [mA, plot, makeMacro("macro"), branch("b1"), mB];
      const accepted = { ...before, passedNodeIds: ["mA", "plot", "macro"] };

      it("goes to the measurement that feeds it, so the branch decides on a new output", () => {
        const state = opened(nodes, {
          ...before,
          passedNodeIds: ["mA", "plot", "macro", "b1"],
          branchVisitCounts: { b1: 1 },
        });
        expect(returnToOverviewState(state)).toMatchObject({
          currentFlowStep: 0,
          ...NO_SCAN,
          passedNodeIds: [],
          branchVisitCounts: {},
          cellOutputs: {},
        });
      });

      it("does not offer the same reading again when a branch comes before it", () => {
        const order = [mA, plot, branch("b1"), makeMacro("macro"), mB];
        const state = opened(order, { ...before, passedNodeIds: ["mA", "plot", "b1", "macro"] });
        expect(returnToOverviewState(state)).toMatchObject({ currentFlowStep: 0, ...NO_SCAN });
      });

      it("goes to the last of the measurements before it", () => {
        const order = [makeMeasurement("m0"), mA, plot, makeMacro("macro"), mB];
        const state = opened(order, { ...before, passedNodeIds: ["m0", "mA", "plot", "macro"] });
        expect(returnToOverviewState(state)).toMatchObject({
          currentFlowStep: 1,
          passedNodeIds: ["m0"],
        });
      });

      it("leaves out a macro on a path that was not taken", () => {
        const order = [mA, plot, branch("b1"), makeMacro("macro"), mB];
        const state = opened(order, { ...before, passedNodeIds: ["mA", "plot", "b1"] });
        expect(returnToOverviewState(state)).toMatchObject({ currentFlowStep: 2 });
      });

      it("counts a macro from the moment its result is accepted", () => {
        const state = inFlow({
          flowNodes: nodes,
          currentFlowStep: 2,
          ...scan("mA", "plot"),
        });
        expect(nextStepState(state)).toEqual({
          currentFlowStep: 3,
          passedNodeIds: accepted.passedNodeIds,
        });
      });
    });

    it("keeps what was there before the question", () => {
      const before = { ...scan("mA", "plot"), cellOutputs: { mA: { value: 1 } } };
      const state = opened([mA, plot, branch("b1"), mB], {
        ...before,
        passedNodeIds: ["mA", "plot", "b1"],
      });
      expect({ ...state, ...returnToOverviewState(state) }).toMatchObject({
        currentFlowStep: 2,
        ...before,
      });
    });

    it("keeps everything on the direct way back", () => {
      const state = opened([mA, plot, mB], scan("mA"));
      expect({ ...state, ...returnToOverviewState(state) }).toEqual({
        ...state,
        currentFlowStep: 2,
        isFromOverview: false,
      });
    });
  });
});
