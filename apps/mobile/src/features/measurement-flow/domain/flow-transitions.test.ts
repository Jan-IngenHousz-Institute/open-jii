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
});
