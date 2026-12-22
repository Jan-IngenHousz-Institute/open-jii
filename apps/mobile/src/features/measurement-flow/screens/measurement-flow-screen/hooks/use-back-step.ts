import { useCallback } from "react";
import { Keyboard } from "react-native";
import { previousStepState } from "~/features/measurement-flow/domain/flow-transitions";
import { useExitFlowSheetStore } from "~/features/measurement-flow/stores/use-exit-flow-sheet-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";

/**
 * Goes one step back. Where there is no step to go back to, `previousStep`
 * throws the whole flow away, so this asks first: pause or discard.
 */
export function useBackStep(): () => void {
  return useCallback(() => {
    Keyboard.dismiss();
    const flow = useMeasurementFlowStore.getState();
    const next = previousStepState(flow);
    const abandonsFlow = "experimentId" in next && next.experimentId === undefined;
    if (abandonsFlow) useExitFlowSheetStore.getState().open();
    else flow.previousStep();
  }, []);
}
