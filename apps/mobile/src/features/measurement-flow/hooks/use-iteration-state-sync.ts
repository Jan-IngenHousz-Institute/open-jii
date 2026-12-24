import { useEffect } from "react";
import { hasUnresolvedSnapshotCode } from "~/features/measurement-flow/domain/flow-snapshots";
import {
  carryForwardAnswers,
  findNextMandatoryStep,
  firstManualQuestionNodeId,
} from "~/features/measurement-flow/domain/iteration";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import type { FlowNode } from "~/shared/measurements/flow-node";

/**
 * On every new iteration of the measurement flow, carry forward once the
 * remembered / auto-incremented answers from the previous iteration and
 * jump the user to the first step that still needs manual input.
 *
 * The rules are pure functions in ../domain/iteration.ts; this hook only
 * reads the stores, applies the carried answers, and anchors the
 * AutoProceededSummary banner for the new iteration.
 */
export function useIterationStateSync(flowNodes: FlowNode[]): void {
  const iterationCount = useMeasurementFlowStore((s) => s.iterationCount);
  const setCurrentFlowStep = useMeasurementFlowStore((s) => s.setCurrentFlowStep);
  const setIterationAnchor = useMeasurementFlowStore((s) => s.setIterationAnchor);

  useEffect(() => {
    // After a restart the nodes change once more, when their code is put back. Running
    // before that too would return to a branch that has already routed.
    if (flowNodes.length === 0 || hasUnresolvedSnapshotCode(flowNodes)) return;

    const { answersHistory, startCycle } = useFlowAnswersStore.getState();
    // Older versions stored answers for the next iteration ahead. They can be out of date.
    if (answersHistory.length > iterationCount + 1) {
      useFlowAnswersStore.setState({ answersHistory: answersHistory.slice(0, iterationCount + 1) });
    }
    if (iterationCount === 0) return;

    // Only once per iteration: this also runs on resume, and by then a person
    // may have changed or cleared a carried answer.
    if (answersHistory.length === iterationCount) {
      startCycle(
        iterationCount,
        carryForwardAnswers({
          flowNodes,
          iterationCount,
          answers: useFlowAnswersStore.getState(),
        }),
      );
    }

    const answers = useFlowAnswersStore.getState();
    setIterationAnchor({
      iteration: iterationCount,
      nodeId: firstManualQuestionNodeId(flowNodes, answers),
    });

    const first = findNextMandatoryStep({ fromIndex: -1, flowNodes, iterationCount, answers });
    setCurrentFlowStep(first < flowNodes.length ? first : 0);
  }, [iterationCount, flowNodes, setCurrentFlowStep, setIterationAnchor]);
}
