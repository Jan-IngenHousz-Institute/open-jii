import { useScannerCommandExecutorStore } from "~/features/connection/stores/use-scanner-command-executor-store";
import { useExperimentSelectionStore } from "~/features/experiments/stores/use-experiment-selection-store";
import { findNextMandatoryStep } from "~/features/measurement-flow/domain/iteration";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useFlowSnapshotsStore } from "~/features/measurement-flow/stores/use-flow-snapshots-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";

// The sanctioned imperative entry points over the flow stores. Components
// and hooks call these; the rules themselves live in ../domain.

/**
 * Goes from an answered question to the first step that still needs manual
 * input, past questions whose answer was carried into this iteration.
 */
export function advanceFromQuestion(): void {
  const flow = useMeasurementFlowStore.getState();
  const nextMandatory = findNextMandatoryStep({
    fromIndex: flow.currentFlowStep,
    flowNodes: flow.flowNodes,
    iterationCount: flow.iterationCount,
    answers: useFlowAnswersStore.getState(),
  });
  if (flow.isFromOverview) {
    flow.returnToOverview();
  } else if (nextMandatory >= flow.flowNodes.length) {
    // Every remaining step is done – trigger iteration completion / wrap-around
    flow.nextStep();
  } else {
    flow.setCurrentFlowStep(nextMandatory);
  }
}

function cancelRunningScan(): void {
  const scanner = useScannerCommandExecutorStore.getState();
  if (scanner.isExecuting) void scanner.cancelAll();
}

/**
 * Opens an answer from the overview. A scan can still run there after a pause. It
 * belongs to the answers as they were, so it is cancelled.
 */
export function openAnswer(questionIndex: number): void {
  cancelRunningScan();
  useMeasurementFlowStore.getState().navigateToQuestionFromOverview(questionIndex);
}

/**
 * Tear down the whole flow session: active flow, its persisted snapshots,
 * answer history, and the experiment selection. A scan that still runs is
 * cancelled, because its result has no place to go.
 */
export function teardownFlow(): void {
  cancelRunningScan();
  useMeasurementFlowStore.getState().resetFlow();
  useFlowSnapshotsStore.getState().clear();
  useFlowAnswersStore.getState().clearHistory();
  useExperimentSelectionStore.getState().setSelectedExperimentId(undefined);
}
