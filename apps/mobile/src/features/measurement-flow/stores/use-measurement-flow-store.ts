import AsyncStorage from "@react-native-async-storage/async-storage";
import { v4 as uuidv4 } from "uuid";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { stripSnapshotCode } from "~/features/measurement-flow/domain/flow-snapshots";
import type {
  DevicePlanEntry,
  FlowState,
  MatchedPath,
  ScanResult,
  ScanResultEntry,
} from "~/features/measurement-flow/domain/flow-transitions";
import {
  dismissQuestionsSubmitState,
  finishFlowState,
  initialFlowState,
  navigateToQuestionFromOverviewState,
  nextStepState,
  previousStepState,
  recordBranchJumpState,
  recordScanState,
  resetFlowState,
  retryIterationState,
  returnToOverviewState,
} from "~/features/measurement-flow/domain/flow-transitions";
import type { FlowEdge, FlowNode } from "~/shared/measurements/flow-node";

import type { WorkbookCell } from "@repo/api/domains/workbook/workbook-cells.schema";

interface MeasurementFlowStore extends FlowState {
  // AutoProceededSummary anchor: first manual question at the start of the
  // current iteration (set by useIterationStateSync). Deliberately NOT
  // persisted; on relaunch it is recomputed by the resume-path sync.
  iterationAnchor?: { iteration: number; nodeId?: string };

  setExperimentId: (experimentId: string, experimentLabel?: string) => void;
  setCurrentStep: (step: number) => void;
  setCurrentFlowStep: (step: number) => void;
  nextStep: () => void;
  previousStep: () => void;
  reset: () => void;

  setFlowNodes: (nodes: FlowNode[]) => void;
  // Resume-only: replaces flowNodes without resetting progress, unlike
  // setFlowNodes/setFlowGraph.
  rehydrateFlowNodes: (nodes: FlowNode[]) => void;
  setFlowGraph: (
    nodes: FlowNode[],
    edges: FlowEdge[],
    cells: WorkbookCell[],
    workbookVersionId?: string,
    workbookId?: string,
  ) => void;
  setLastMatchedPath: (path: MatchedPath | undefined) => void;
  incrementBranchVisit: (nodeId: string) => void;
  recordBranchJump: (landing: number) => void;
  resetFlow: () => void;
  retryCurrentIteration: () => void;
  finishFlow: () => void;
  // producerCellId records which cell (protocol or command) yielded the result;
  // omitting it clears any stale attribution.
  setScanResult: (result: ScanResult | undefined, producerCellId?: string) => void;
  // Multi-scan: per-device results in connect order; scanResult mirrors the
  // Primary device's result for branch evaluation and legacy consumers.
  setScanResults: (results: ScanResultEntry[], producerCellId?: string) => void;
  // Persists a macro/analysis output under its cell id for downstream reads.
  setCellOutput: (cellId: string, data: unknown) => void;
  // Dispatcher branch routing: the per-device plan plus the target node ids
  // the round covers beyond the routed-to node (skipped once by nextStep).
  // Passing plan=undefined deactivates dispatch entirely.
  setDevicePlan: (plan: DevicePlanEntry[] | undefined, consumedNodeIds: string[]) => void;
  // Round done: drop the plan but keep consumedNodeIds so advancing still
  // skips the other targets once.
  completeDevicePlan: () => void;
  setIterationAnchor: (anchor: { iteration: number; nodeId?: string }) => void;
  dismissQuestionsSubmit: () => void;
  navigateToQuestionFromOverview: (questionIndex: number) => void;
  returnToOverview: () => void;
}

// Persisted store: a mid-flow blur (background/kill/tab switch) is itself the
// "pause"; relaunch rehydrates the active flow, incl. workbook cells/edges and
// branch state so a resumed branching flow keeps routing offline. Progression
// rules live in ../domain/flow-transitions.ts; the actions here just delegate.
export const useMeasurementFlowStore = create<MeasurementFlowStore>()(
  persist(
    (set, get) => ({
      ...initialFlowState,
      iterationAnchor: undefined,

      setExperimentId: (experimentId, experimentLabel) =>
        set({
          experimentId,
          experimentLabel,
          // Starting from the picker is always a new workbook attempt, even
          // when the user selects the same experiment again.
          workbookRunId: uuidv4(),
        }),

      setCurrentStep: (step) => set({ currentStep: step }),
      setCurrentFlowStep: (step) => set({ currentFlowStep: step }),

      nextStep: () =>
        set((state) => {
          const next = nextStepState(state);
          return next.iterationCount !== undefined && next.iterationCount > state.iterationCount
            ? { ...next, workbookRunId: uuidv4() }
            : next;
        }),
      previousStep: () => set(previousStepState),

      // Route through resetFlow so the persisted slice is cleared too.
      reset: () => get().resetFlow(),

      setFlowNodes: (nodes) =>
        set({
          flowNodes: nodes,
          currentFlowStep: 0,
          cells: [],
          edges: [],
          branchVisitCounts: {},
          lastMatchedPath: undefined,
          branchReturnStack: [],
          measuredNodeIds: [],
        }),

      rehydrateFlowNodes: (nodes) => set({ flowNodes: nodes }),

      setFlowGraph: (nodes, edges, cells, workbookVersionId, workbookId) =>
        set({
          flowNodes: nodes,
          edges,
          cells,
          workbookVersionId,
          workbookId,
          currentFlowStep: 0,
          branchVisitCounts: {},
          lastMatchedPath: undefined,
          branchReturnStack: [],
          measuredNodeIds: [],
        }),

      setLastMatchedPath: (path) => set({ lastMatchedPath: path }),

      incrementBranchVisit: (nodeId) =>
        set((state) => ({
          branchVisitCounts: {
            ...state.branchVisitCounts,
            [nodeId]: (state.branchVisitCounts[nodeId] ?? 0) + 1,
          },
        })),

      recordBranchJump: (landing) => set((state) => recordBranchJumpState(state, landing)),

      resetFlow: () => set({ ...resetFlowState(), iterationAnchor: undefined }),

      retryCurrentIteration: () => set(retryIterationState()),

      finishFlow: () => set(finishFlowState),

      setScanResult: (result, producerCellId) =>
        set((state) =>
          recordScanState(state, result === undefined ? undefined : [{ result }], producerCellId),
        ),

      setScanResults: (results, producerCellId) =>
        set((state) => recordScanState(state, results, producerCellId)),

      setCellOutput: (cellId, data) =>
        set((state) => ({ cellOutputs: { ...state.cellOutputs, [cellId]: data } })),

      setDevicePlan: (plan, consumedNodeIds) =>
        set((state) => ({
          devicePlan: plan,
          consumedNodeIds,
          dispatch: plan && { step: state.currentFlowStep, plan, consumedNodeIds },
        })),

      completeDevicePlan: () => set({ devicePlan: undefined }),

      setIterationAnchor: (anchor) => set({ iterationAnchor: anchor }),

      dismissQuestionsSubmit: () =>
        set((state) => ({ ...dismissQuestionsSubmitState(state), workbookRunId: uuidv4() })),

      navigateToQuestionFromOverview: (questionIndex) =>
        set((state) => navigateToQuestionFromOverviewState(state, questionIndex)),

      returnToOverview: () => set(returnToOverviewState),
    }),
    {
      name: "measurement-flow-storage",
      storage: createJSONStorage(() => AsyncStorage),
      // v3 wire format, pinned by flow-store-persistence.test.ts. Older flows are
      // dropped on upgrade and the user returns to experiment selection: v1 had
      // no trustworthy workbookRunId, and v2 kept protocol/macro code inside
      // flowNodes with no snapshots store to back it, so its first write on
      // this build would strip the code with nothing to re-hydrate from.
      version: 3,
      migrate: (persisted, version) =>
        (version < 3 ? initialFlowState : persisted) as MeasurementFlowStore,
      // Flows paused before measuredNodeIds was saved know only their last scan.
      merge: (persisted, current) => {
        const saved = persisted as Partial<FlowState> | undefined;
        const { scanResult, producerCellId } = saved ?? {};
        const measuredNodeIds =
          saved?.measuredNodeIds ?? (scanResult && producerCellId ? [producerCellId] : []);
        return { ...current, ...saved, measuredNodeIds };
      },
      // protocolId was dropped from the persisted slice; uploads resolve it
      // from the exact producer measurement node. Legacy payloads carrying it
      // merge in as an ignored extra key.
      //
      // flowNodes are persisted without protocol/macro snapshot code; it lives
      // in useFlowSnapshotsStore (written once per flow) and
      // useResumeSnapshotHydration re-attaches it on resume. Stripped here so
      // in-memory state is unaffected.
      partialize: (state) => ({
        experimentId: state.experimentId,
        experimentLabel: state.experimentLabel,
        workbookVersionId: state.workbookVersionId,
        workbookId: state.workbookId,
        workbookRunId: state.workbookRunId,
        currentStep: state.currentStep,
        flowNodes: stripSnapshotCode(state.flowNodes),
        currentFlowStep: state.currentFlowStep,
        iterationCount: state.iterationCount,
        isFlowFinished: state.isFlowFinished,
        isQuestionsSubmitPending: state.isQuestionsSubmitPending,
        scanResult: state.scanResult,
        scanResults: state.scanResults,
        producerCellId: state.producerCellId,
        cellOutputs: state.cellOutputs,
        isFromOverview: state.isFromOverview,
        overviewReturnStep: state.overviewReturnStep,
        cells: state.cells,
        edges: state.edges,
        branchVisitCounts: state.branchVisitCounts,
        lastMatchedPath: state.lastMatchedPath,
        branchReturnStack: state.branchReturnStack,
        measuredNodeIds: state.measuredNodeIds,
      }),
    },
  ),
);
