import type { FlowEdge, FlowNode } from "~/shared/measurements/flow-node";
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

/** A device-scoped branch's routing as it was made, and the step of that branch. */
export interface Dispatch {
  step: number;
  plan: DevicePlanEntry[];
  consumedNodeIds: string[];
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
  // The last dispatch of this iteration, kept after its round is done and its
  // skips are used up. Transient like devicePlan.
  dispatch?: Dispatch;
  // Measurement and command steps that gave a result in this iteration, and
  // macro steps whose result was accepted. The answers before them are in use.
  measuredNodeIds: string[];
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
  dispatch: undefined,
  measuredNodeIds: [],
};

// Iteration-scoped branch routing, cleared on every new iteration, retry,
// dismiss or reset so a fresh pass re-evaluates branches from scratch.
const clearedBranchIteration: Partial<FlowState> = {
  branchVisitCounts: {},
  lastMatchedPath: undefined,
  branchReturnStack: [],
  devicePlan: undefined,
  consumedNodeIds: [],
  dispatch: undefined,
  measuredNodeIds: [],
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

function firstMeasurementStep(flowNodes: FlowNode[]): number {
  return flowNodes.findIndex((n) => n.type === "measurement");
}

export function nextStepState(state: FlowState): Partial<FlowState> {
  if (state.isFromOverview) {
    return returnToOverviewState(state);
  }
  if (state.experimentId && state.flowNodes.length > 0) {
    const left = state.flowNodes[state.currentFlowStep];
    const accepted = left?.type === "analysis" ? withMeasured(state, left.id) : {};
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
        ...accepted,
        currentFlowStep: nextFlowStep,
        consumedNodeIds: state.consumedNodeIds.filter((id) => !skippedIds.includes(id)),
      };
    }
    return { ...accepted, currentFlowStep: nextFlowStep };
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

// Back to the step the question was opened from, or to an earlier one that has
// used the answer in this iteration: the answer may have changed, so that step
// measures or decides again. A macro can only run again on a new reading, so it
// leads back to the measurement before it, also when that came before the question.
export function returnToOverviewState(state: FlowState): Partial<FlowState> {
  if (isQuestionsOnlyFlow(state.flowNodes)) {
    return { isQuestionsSubmitPending: true, isFromOverview: false, branchReturnStack: [] };
  }
  const from = state.overviewReturnStep ?? firstMeasurementStep(state.flowNodes);
  const isBetween = (i: number) => i > state.currentFlowStep && i < from;
  const isMeasured = ({ id }: FlowNode) => state.measuredNodeIds.includes(id);
  const isMacro = ({ type }: FlowNode) => type === "analysis";
  const used = state.flowNodes.findIndex(
    (n, i) =>
      isBetween(i) && !isMacro(n) && (isMeasured(n) || Boolean(state.branchVisitCounts[n.id])),
  );
  const macro = state.flowNodes.findIndex((n, i) => isBetween(i) && isMacro(n) && isMeasured(n));
  const reading = state.flowNodes
    .map((n, i) => i < macro && !isMacro(n) && isMeasured(n))
    .lastIndexOf(true);
  const step = Math.min(from, ...[used, reading].filter((i) => i !== -1));
  return {
    ...(step === from ? {} : clearedFromStep(state, step)),
    currentFlowStep: step,
    isFromOverview: false,
    branchReturnStack: [],
  };
}

// Drops what `step` and the steps after it produced. A macro before `step` does
// not run again, so its output stays.
function clearedFromStep(state: FlowState, step: number): Partial<FlowState> {
  const kept = new Set(state.flowNodes.slice(0, step).map((n) => n.id));
  const keepIds = <T>(record: Record<string, T>) =>
    Object.fromEntries(Object.entries(record).filter(([id]) => kept.has(id)));
  const isScanKept = state.producerCellId !== undefined && kept.has(state.producerCellId);
  return {
    ...clearedBranchIteration,
    ...dispatchFromStep(state, step),
    ...(isScanKept
      ? {}
      : { scanResult: undefined, scanResults: undefined, producerCellId: undefined }),
    cellOutputs: keepIds(state.cellOutputs),
    branchVisitCounts: keepIds(state.branchVisitCounts),
    measuredNodeIds: state.measuredNodeIds.filter((id) => kept.has(id)),
  };
}

// A dispatch made before `step` still stands, so its protocols are skipped again.
// When its round lies ahead, every device needs its own protocol again.
function dispatchFromStep({ dispatch, flowNodes }: FlowState, step: number): Partial<FlowState> {
  if (!dispatch || dispatch.step >= step) return {};
  const targets = new Set(dispatch.plan.map((p) => p.targetCellId));
  const isRoundAhead = flowNodes.findIndex((n) => targets.has(n.id)) >= step;
  const ahead = new Set(flowNodes.slice(step).map((n) => n.id));
  return {
    dispatch,
    devicePlan: isRoundAhead ? dispatch.plan : undefined,
    consumedNodeIds: dispatch.consumedNodeIds.filter((id) => ahead.has(id)),
  };
}

export function recordScanState(
  state: FlowState,
  results: ScanResultEntry[] | undefined,
  producerCellId: string | undefined,
): Partial<FlowState> {
  return {
    scanResults: results,
    scanResult: results?.[0]?.result,
    producerCellId,
    ...(results?.length && producerCellId ? withMeasured(state, producerCellId) : {}),
  };
}

function withMeasured({ measuredNodeIds }: FlowState, id: string): Partial<FlowState> {
  return measuredNodeIds.includes(id) ? {} : { measuredNodeIds: [...measuredNodeIds, id] };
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
