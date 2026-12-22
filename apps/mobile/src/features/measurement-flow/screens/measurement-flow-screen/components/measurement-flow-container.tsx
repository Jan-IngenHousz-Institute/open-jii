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
  const { flowNodes, currentFlowStep, isQuestionsSubmitPending, experimentId } =
    useMeasurementFlowStore();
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

  if (!currentNode) {
    return <EmptyState />;
  }

  return <ActiveState currentNode={currentNode} />;
}
