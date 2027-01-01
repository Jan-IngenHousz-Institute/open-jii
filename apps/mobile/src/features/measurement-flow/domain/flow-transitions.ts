import type { FlowEdge, FlowNode, FlowNodeType } from "~/shared/measurements/flow-node";
import { isQuestionsOnlyFlow } from "~/shared/measurements/flow-node";

import type { WorkbookCell } from "@repo/api/domains/workbook/workbook-cells.schema";

// Raw MultispeQ output: device-defined JSON the flow stores verbatim and
// hands to macro evaluation / upload. Persisted, so keep it structural.
export type ScanResult = Record<string, unknown>;

/** One device's scan output; device is absent for legacy single-device results. */
export interface ScanResultEntry {
  device?: {
    id: string;
    name: string;
    family?: string;
    firmwareVersion?: string;
    /**
     * The sensor's hardware address as seen by this phone, set only when the
     * transport gives a real one (Bluetooth MAC). USB device ids are transient
     * across replugs, so they are not an identity and are left out.
     */
    address?: string;
  };
  result: ScanResult;
  /** Dispatch rounds: the protocol this device actually ran (per-device upload). */
  protocolId?: string;
  protocolName?: string;
}

/** One device's routing from a device-scoped (dispatcher) branch. */
export interface DevicePlanEntry {
  deviceId: string;
  targetCellId: string;
}

/** A round in which each device ran the protocol that a device-scoped branch gave it. */
export interface Dispatch {
  branchTurn: number;
  /** The other protocols of the round, which are skipped after it. */
  consumedNodeIds: string[];
  /** Names the devices, so it is NOT persisted. */
  plan?: DevicePlanEntry[];
}

/** The branch path the flow last routed through, surfaced inline in the hero. */
export interface MatchedPath {
  label: string;
  color: string;
}

/** A branch jump: its landing node index and the step Back should return to. */
export interface BranchReturn {
  landing: number;
  step: number;
}

// The persisted flow-session state. Field names ARE the AsyncStorage wire
// format (see flow-store-persistence.test.ts); renaming or removing one
// requires a persist version bump + migrate, or paused field flows are lost.
export interface FlowState {
  experimentId?: string;
  experimentLabel?: string;
  // Immutable workbook version whose protocol/macro snapshots this run uses.
  // Uploaded with measurements so cloud macro execution resolves the same code.
  workbookVersionId?: string;
  // The workbook that version belongs to. Uploaded alongside so a stored
  // measurement can re-run its macro against the producing workbook even if
  // the experiment is later detached or re-attached elsewhere.
  workbookId?: string;
  // One stable UUID for the complete workbook attempt. Every measurement in
  // the attempt carries it, including sequential single-device nodes.
  workbookRunId?: string;
  currentStep: number;
  flowNodes: FlowNode[];
  currentFlowStep: number;
  iterationCount: number;
  isFlowFinished: boolean;
  isQuestionsSubmitPending: boolean;
  scanResult?: ScanResult;
  // Per-device results from the last Multi-scan round (see CONTEXT.md).
  // scanResult mirrors scanResults[0]?.result so single-device consumers and
  // branch evaluation keep reading the Primary device's result.
  scanResults?: ScanResultEntry[];
  // Cell id of the producer (protocol or command) that yielded scanResult;
  // keys the synthetic output cell in hydrateCells for branch evaluation.
  producerCellId?: string;
  // Macro/analysis outputs keyed by cell id so downstream branches and macros
  // can read them on-device (the web runtime stores these as output cells).
  cellOutputs: Record<string, unknown>;
  isFromOverview: boolean;
  // The step whose overview opened the question. Absent in flows paused by older versions.
  overviewReturnStep?: number;
  // Workbook-derived data for on-device branch evaluation; empty for legacy
  // flow-only experiments. Persisted so a resumed branching flow keeps routing.
  cells: WorkbookCell[];
  edges: FlowEdge[];
  lastMatchedPath?: MatchedPath;
  branchVisitCounts: Record<string, number>;
  branchReturnStack: BranchReturn[];
  // Transient dispatch routing from a device-scoped branch (NOT persisted:
  // excluded from partialize; a resumed flow re-broadcasts like before).
  devicePlan?: DevicePlanEntry[];
  // Dispatch targets already executed this round; nextStep skips each once.
  consumedNodeIds: string[];
  // Keyed by the visit in passedNodeIds. Two rounds at the same step can use different plans.
  dispatches: Record<number, Dispatch>;
  // The steps of this iteration in the order they were passed: answered questions,
  // measurements and commands with a result, accepted macros and branches that
  // decided. In a loop a step is listed each time.
  passedNodeIds: string[];
}

export const initialFlowState: FlowState = {
  experimentId: undefined,
  experimentLabel: undefined,
  workbookVersionId: undefined,
  workbookId: undefined,
  workbookRunId: undefined,
  currentStep: 0,
  flowNodes: [],
  currentFlowStep: 0,
  iterationCount: 0,
  isFlowFinished: false,
  isQuestionsSubmitPending: false,
  scanResult: undefined,
  scanResults: undefined,
  producerCellId: undefined,
  cellOutputs: {},
  isFromOverview: false,
  overviewReturnStep: undefined,
  cells: [],
  edges: [],
  lastMatchedPath: undefined,
  branchVisitCounts: {},
  branchReturnStack: [],
  devicePlan: undefined,
  consumedNodeIds: [],
  dispatches: {},
  passedNodeIds: [],
};

// Iteration-scoped branch routing, cleared on every new iteration, retry,
// dismiss or reset so a fresh pass re-evaluates branches from scratch.
const clearedBranchIteration: Partial<FlowState> = {
  branchVisitCounts: {},
  lastMatchedPath: undefined,
  branchReturnStack: [],
  devicePlan: undefined,
  consumedNodeIds: [],
  dispatches: {},
  passedNodeIds: [],
};

// One readable interpretation of the mode flags. Precedence mirrors the
// branch order of the transitions below.
export type FlowMode = "preFlow" | "overviewDetour" | "finished" | "reviewPending" | "inFlow";

export function flowMode(state: FlowState): FlowMode {
  if (state.isFromOverview) return "overviewDetour";
  if (state.isFlowFinished) return "finished";
  if (state.isQuestionsSubmitPending) return "reviewPending";
  if (state.experimentId && state.flowNodes.length > 0) return "inFlow";
  return "preFlow";
}

const stepOf = (state: FlowState, id: string) => state.flowNodes.findIndex((n) => n.id === id);

const isOfType = (state: FlowState, id: string, type: FlowNodeType) =>
  state.flowNodes.some((n) => n.id === id && n.type === type);

// The first step that surely ran: nothing before the first branch is left out.
function firstCertainStep({ flowNodes, branchVisitCounts }: FlowState): number {
  return flowNodes.findIndex((n) => n.type === "measurement" || branchVisitCounts[n.id]);
}

export function nextStepState(state: FlowState): Partial<FlowState> {
  if (state.isFromOverview) {
    return returnToOverviewState(state);
  }
  if (state.experimentId && state.flowNodes.length > 0) {
    const left = state.flowNodes[state.currentFlowStep];
    const isPassed = left?.type === "analysis" || left?.type === "question";
    const passed = isPassed ? withPassed(state, left.id) : {};
    // Skip dispatch targets the last device round already executed, each once.
    let nextFlowStep = state.currentFlowStep + 1;
    const skippedIds: string[] = [];
    while (
      nextFlowStep < state.flowNodes.length &&
      state.consumedNodeIds.includes(state.flowNodes[nextFlowStep].id)
    ) {
      skippedIds.push(state.flowNodes[nextFlowStep].id);
      nextFlowStep += 1;
    }
    if (nextFlowStep >= state.flowNodes.length) {
      if (isQuestionsOnlyFlow(state.flowNodes)) {
        return { isQuestionsSubmitPending: true, currentFlowStep: state.flowNodes.length };
      }
      // Iteration wraps: start the next pass and clear its branch routing.
      return {
        currentFlowStep: 0,
        iterationCount: state.iterationCount + 1,
        ...clearedBranchIteration,
      };
    }
    if (skippedIds.length > 0) {
      return {
        ...passed,
        currentFlowStep: nextFlowStep,
        consumedNodeIds: state.consumedNodeIds.filter((id) => !skippedIds.includes(id)),
      };
    }
    return { ...passed, currentFlowStep: nextFlowStep };
  }
  return { currentStep: state.currentStep + 1 };
}

export function previousStepState(state: FlowState): Partial<FlowState> {
  if (state.isFromOverview) {
    return returnToOverviewState(state);
  }
  if (state.experimentId && state.flowNodes.length > 0) {
    if (state.isQuestionsSubmitPending) {
      return { isQuestionsSubmitPending: false, currentFlowStep: state.flowNodes.length - 1 };
    }
    // If we arrived here via a branch jump, unwind the jump (return to the step
    // before the branch) rather than stepping into a node the path skipped.
    const branchReturn = state.branchReturnStack[state.branchReturnStack.length - 1];
    const isBranchReturn = !!branchReturn && branchReturn.landing === state.currentFlowStep;
    if (isBranchReturn && branchReturn.step >= 0) {
      return {
        currentFlowStep: branchReturn.step,
        branchReturnStack: state.branchReturnStack.slice(0, -1),
      };
    }
    if (state.currentFlowStep > 0 && !isBranchReturn) {
      return { currentFlowStep: state.currentFlowStep - 1 };
    }
    // Backing out of step 0 (or a branch that jumped from before the flow)
    // abandons the active flow entirely. Leaves isFromOverview untouched.
    return {
      experimentId: undefined,
      experimentLabel: undefined,
      workbookVersionId: undefined,
      workbookId: undefined,
      workbookRunId: undefined,
      currentStep: 0,
      flowNodes: [],
      currentFlowStep: 0,
      iterationCount: 0,
      isFlowFinished: false,
      isQuestionsSubmitPending: false,
      scanResult: undefined,
      scanResults: undefined,
      producerCellId: undefined,
      cellOutputs: {},
      cells: [],
      edges: [],
      ...clearedBranchIteration,
    };
  }
  return { currentStep: Math.max(0, state.currentStep - 1) };
}

export function resetFlowState(): Partial<FlowState> {
  return { ...initialFlowState };
}

export function retryIterationState(): Partial<FlowState> {
  return {
    currentFlowStep: 0,
    isQuestionsSubmitPending: false,
    scanResult: undefined,
    scanResults: undefined,
    producerCellId: undefined,
    cellOutputs: {},
    isFromOverview: false,
    ...clearedBranchIteration,
  };
}

export function finishFlowState(state: FlowState): Partial<FlowState> {
  return {
    currentFlowStep: state.flowNodes.length,
    isFlowFinished: true,
    isQuestionsSubmitPending: false,
    isFromOverview: false,
  };
}

export function dismissQuestionsSubmitState(state: FlowState): Partial<FlowState> {
  return {
    isQuestionsSubmitPending: false,
    currentFlowStep: 0,
    iterationCount: state.iterationCount + 1,
    scanResult: undefined,
    scanResults: undefined,
    producerCellId: undefined,
    cellOutputs: {},
    ...clearedBranchIteration,
  };
}

export function navigateToQuestionFromOverviewState(
  state: FlowState,
  questionIndex: number,
): Partial<FlowState> {
  return {
    currentFlowStep: questionIndex,
    overviewReturnStep: state.currentFlowStep,
    isFromOverview: true,
    isQuestionsSubmitPending: false,
    branchReturnStack: [],
  };
}

// Back to the step the question was opened from, or to the first one that has used
// the answer in this iteration: the answer may have changed, so that step measures
// or decides again.
export function returnToOverviewState(state: FlowState): Partial<FlowState> {
  if (isQuestionsOnlyFlow(state.flowNodes)) {
    return { isQuestionsSubmitPending: true, isFromOverview: false, branchReturnStack: [] };
  }
  const { flowNodes, currentFlowStep, passedNodeIds } = state;
  if (state.isFromOverview && state.overviewReturnStep === undefined) {
    // Older versions lost the return position during an edit. Start the reading
    // again without carrying results that belonged to the previous answer.
    return { ...retryIterationState(), currentFlowStep: firstCertainStep(state) };
  }
  const from = state.overviewReturnStep ?? firstCertainStep(state);
  const answered = passedNodeIds.lastIndexOf(flowNodes[currentFlowStep]?.id);
  // Older saves have no question visits. Workbook order alone cannot reconstruct a
  // loop or tell which protocols ran together. Re-enter on the known path instead
  // of broadcasting a protocol that the original branch might have skipped.
  if (
    answered === -1 &&
    (Object.entries(state.branchVisitCounts).some(
      ([id, count]) => count > 1 || stepOf(state, id) > from,
    ) ||
      Object.values(state.dispatches).some((round) => !round.plan))
  ) {
    return { ...retryIterationState(), currentFlowStep: firstCertainStep(state) };
  }
  const starts = restartTurns(state);
  let earliest = passedNodeIds.length;
  for (const [turn, id] of passedNodeIds.entries()) {
    // A branch can jump over the question. Then the order of the workbook counts.
    const step = stepOf(state, id);
    const isAfter = answered === -1 ? step > currentFlowStep && step < from : turn > answered;
    const start = starts[turn];
    if (isAfter && start !== undefined) earliest = Math.min(earliest, start);
  }
  return {
    ...(earliest === passedNodeIds.length
      ? { currentFlowStep: from }
      : restartedFrom(state, earliest)),
    isFromOverview: false,
    branchReturnStack: [],
  };
}

// A branch can depend on a macro that depends on a device round that started at
// another branch. Resolve each visit once in order, even when the workbook loops.
function restartTurns(state: FlowState): (number | undefined)[] {
  const { passedNodeIds, dispatches } = state;
  const starts: (number | undefined)[] = [];
  const lastVisit = new Map(passedNodeIds.map((id, turn) => [id, turn]));
  const isReading = passedNodeIds.map((id) => isOfType(state, id, "measurement"));
  const lastReading = isReading.lastIndexOf(true);
  const seen = new Map<string, number>();
  let readingStart: number | undefined;
  let firstBranch: number | undefined;
  for (const [turn, id] of passedNodeIds.entries()) {
    if (isReading[turn]) {
      // After a restart, the branch needs to assign the devices again.
      const round = dispatches[turn];
      readingStart = round && !round.plan ? starts[round.branchTurn] : turn;
      starts[turn] = readingStart;
    } else if (isOfType(state, id, "branch")) {
      firstBranch ??= turn;
      let start = turn;
      for (const source of branchSources(state, id)) {
        const used = seen.get(source);
        if (used === undefined) continue;
        // Only the last reading and the latest output of each macro are still available.
        const saved = isReading[used] ? lastReading : lastVisit.get(source);
        if (used !== saved) start = Math.min(start, starts[used] ?? turn);
      }
      starts[turn] = start;
    } else if (isOfType(state, id, "analysis")) {
      // Older saves can lack the reading. The first branch leads back to it.
      starts[turn] = readingStart ?? firstBranch;
    }
    seen.set(id, turn);
  }
  return starts;
}

export function withoutPlans(dispatches: FlowState["dispatches"]): FlowState["dispatches"] {
  return Object.fromEntries(
    Object.entries(dispatches).map(([id, dispatch]) => [id, { ...dispatch, plan: undefined }]),
  );
}

/** The measurements, commands and macros whose result the branch decides on. */
function branchSources(state: FlowState, branchId: string): string[] {
  return state.cells
    .flatMap((cell) => (cell.id === branchId && cell.type === "branch" ? cell.paths : []))
    .flatMap((path) => path.conditions.map((c) => c.sourceCellId))
    .filter((id) => isOfType(state, id, "measurement") || isOfType(state, id, "analysis"));
}

// At the step of `turn` again, without what it and the turns after it produced.
function restartedFrom(state: FlowState, turn: number): Partial<FlowState> {
  const { passedNodeIds, dispatches, producerCellId } = state;
  const id = passedNodeIds[turn];
  const step = stepOf(state, id);
  const kept = passedNodeIds.slice(0, turn);
  const dropped = passedNodeIds.slice(turn);
  const dispatch = dispatches[turn];
  const earlierRounds = Object.entries(dispatches).filter(([index]) => Number(index) < turn);
  const keepIds = <T>(record: Record<string, T>) =>
    Object.fromEntries(Object.entries(record).filter(([key]) => !dropped.includes(key)));
  const isScanKept =
    producerCellId && kept.includes(producerCellId) && !dropped.includes(producerCellId);
  return {
    ...clearedBranchIteration,
    ...(isScanKept
      ? {}
      : { scanResult: undefined, scanResults: undefined, producerCellId: undefined }),
    currentFlowStep: step,
    cellOutputs: keepIds(state.cellOutputs),
    branchVisitCounts: keepIds(state.branchVisitCounts),
    passedNodeIds: kept,
    dispatches: Object.fromEntries(earlierRounds),
    devicePlan: dispatch?.plan,
    // At a round, restore exactly its own skips. Between rounds, only the most recent
    // dispatch can have protocols left to skip.
    consumedNodeIds:
      dispatch?.consumedNodeIds ??
      earlierRounds.at(-1)?.[1].consumedNodeIds.filter((other) => stepOf(state, other) >= step) ??
      [],
  };
}

/**
 * The steps that were passed in a flow that was paused before `passedNodeIds` was saved,
 * in the order of the workbook. From the start, and from where a branch led, the flow went
 * step by step to the next branch that decided. Elsewhere only a result shows that a step
 * ran. An output can be from an earlier iteration: the person then measures once more than
 * needed.
 */
export function stepsOfOlderFlow(
  state: FlowState,
): Pick<FlowState, "passedNodeIds" | "dispatches" | "overviewReturnStep"> {
  const { flowNodes, currentFlowStep, branchReturnStack, isFromOverview, overviewReturnStep } =
    state;
  // Opening an answer cleared the branch stack in older builds. Even with the
  // return step, we cannot tell which branch assigned the devices. On leaving
  // the edit, replay from the first known step instead of guessing the plan.
  if (isFromOverview && Object.keys(state.branchVisitCounts).length > 0) {
    return { passedNodeIds: [], dispatches: {}, overviewReturnStep: undefined };
  }
  const here = isFromOverview ? (overviewReturnStep ?? currentFlowStep) : currentFlowStep;
  const lastReading = flowNodes.findIndex((n) => n.id === state.producerCellId);
  let isOnPath = true;
  const passed = flowNodes.slice(0, here + 1).filter((n, i) => {
    isOnPath ||= branchReturnStack.some((r) => r.landing === i);
    const isPassed = isOnPath && i < here;
    if (n.type === "branch" && state.branchVisitCounts[n.id]) {
      isOnPath = false;
      return i < here;
    }
    // A reading further on is from an earlier pass of a loop.
    if (n.type === "measurement")
      return i < lastReading ? isPassed : i === lastReading && Boolean(state.scanResult);
    return n.type === "analysis" && (isPassed || (i < here && n.id in state.cellOutputs));
  });
  // Each device may have run its own protocol where a branch led, so that branch decides again.
  const dispatches = branchReturnStack.flatMap(({ landing, step }) => {
    const branchTurn = passed.indexOf(flowNodes[step + 1]);
    const readingTurn = passed.indexOf(flowNodes[landing]);
    return branchTurn >= 0 && readingTurn > branchTurn && passed[readingTurn].type === "measurement"
      ? [[readingTurn, { branchTurn, consumedNodeIds: [] }]]
      : [];
  });
  return { passedNodeIds: passed.map((n) => n.id), dispatches: Object.fromEntries(dispatches) };
}

export function recordScanState(
  state: FlowState,
  results: ScanResultEntry[] | undefined,
  producerCellId: string | undefined,
): Partial<FlowState> {
  const scan = { scanResults: results, scanResult: results?.[0]?.result, producerCellId };
  if (!results?.length || !producerCellId) return scan;
  const passed = withPassed(state, producerCellId);
  const { devicePlan, passedNodeIds, consumedNodeIds } = state;
  const turn = passedNodeIds.length;
  // Record the plan when its round completes. Planning the next visit must not
  // overwrite the one that supplied a macro on a previous trip through the loop.
  if (
    !devicePlan?.some((p) => p.targetCellId === producerCellId) ||
    !isOfType(state, passedNodeIds[turn - 1], "branch")
  ) {
    return { ...scan, ...passed };
  }
  return {
    ...scan,
    ...passed,
    dispatches: {
      ...state.dispatches,
      [turn]: { branchTurn: turn - 1, consumedNodeIds, plan: devicePlan },
    },
  };
}

function withPassed({ passedNodeIds }: FlowState, ...ids: string[]): Partial<FlowState> {
  return { passedNodeIds: [...passedNodeIds, ...ids] };
}

// A jump from a question passes the questions whose answer was carried into this iteration.
export function goToStepState(state: FlowState, step: number): Partial<FlowState> {
  const { flowNodes, currentFlowStep } = state;
  const isAnswered = flowNodes[currentFlowStep]?.type === "question";
  const questions = flowNodes.slice(currentFlowStep, step).filter((n) => n.type === "question");
  return {
    currentFlowStep: step,
    ...(isAnswered ? withPassed(state, ...questions.map((n) => n.id)) : {}),
  };
}

export function recordBranchVisitState(state: FlowState, id: string): Partial<FlowState> {
  return {
    branchVisitCounts: {
      ...state.branchVisitCounts,
      [id]: (state.branchVisitCounts[id] ?? 0) + 1,
    },
    ...withPassed(state, id),
  };
}

// Records where Back should land after a branch jumps to `landing`. Called with
// currentFlowStep still on the branch node. A branch reached via a prior jump
// (a transparent chained branch) inherits that jump's return and replaces it;
// otherwise Back returns to the step before this branch.
export function recordBranchJumpState(state: FlowState, landing: number): Partial<FlowState> {
  const stack = state.branchReturnStack;
  const top = stack[stack.length - 1];
  if (top?.landing === state.currentFlowStep) {
    return { branchReturnStack: [...stack.slice(0, -1), { landing, step: top.step }] };
  }
  return { branchReturnStack: [...stack, { landing, step: state.currentFlowStep - 1 }] };
}
