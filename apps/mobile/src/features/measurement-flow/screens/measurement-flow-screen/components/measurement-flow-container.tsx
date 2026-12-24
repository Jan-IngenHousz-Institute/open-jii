import React from "react";
import { useIterationStateSync } from "~/features/measurement-flow/hooks/use-iteration-state-sync";
import { useResumeSnapshotHydration } from "~/features/measurement-flow/hooks/use-resume-snapshot-hydration";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";

import { QuestionsOnlySubmitNode } from "./flow-nodes/questions-only-submit-node";
import { ActiveState } from "./flow-states/active-state";
import { EmptyState } from "./flow-states/empty-state";
import { LoadingState } from "./flow-states/loading-state";
import { ResumeUnavailableState } from "./flow-states/resume-unavailable-state";

export function MeasurementFlowContainer() {
  const {
    flowNodes,
    currentFlowStep,
    isQuestionsSubmitPending,
    experimentId,
    iterationCount,
    iterationAnchor,
  } = useMeasurementFlowStore();
  const isFlowInitialized = flowNodes.length > 0;
  const currentNode = flowNodes[currentFlowStep];

  useIterationStateSync(flowNodes);
  // Cold-start resume: gate until protocol/macro code is re-attached.
  const hydration = useResumeSnapshotHydration();

  // Finished or discarded: the screen is on its way out.
  if (!experimentId) return null;

  if (!isFlowInitialized) {
    return <LoadingState />;
  }

  if (hydration === "loading") {
    return <LoadingState />;
  }

  if (hydration === "unavailable") {
    return <ResumeUnavailableState />;
  }

  if (isQuestionsSubmitPending) {
    return <QuestionsOnlySubmitNode />;
  }

  // The carried answers and the first step of a new iteration are not set yet. The
  // question that is there for this one frame would open the keyboard.
  if (iterationCount > 0 && iterationAnchor?.iteration !== iterationCount) return null;

  if (!currentNode) {
    return <EmptyState />;
  }

  return <ActiveState currentNode={currentNode} />;
}
