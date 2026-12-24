import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";

/**
 * Remembers the run and the step at which slow work starts. The returned check
 * says whether the flow is still there: a pause keeps the place, a discard, a new
 * flow or another step does not, and then the reply belongs to nobody.
 */
export function watchFlowStep(): () => boolean {
  const { workbookRunId, currentFlowStep } = useMeasurementFlowStore.getState();
  return () => {
    const now = useMeasurementFlowStore.getState();
    return now.workbookRunId === workbookRunId && now.currentFlowStep === currentFlowStep;
  };
}
