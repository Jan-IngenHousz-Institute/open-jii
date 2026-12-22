import { useRouter } from "expo-router";
import { useRef } from "react";
import { getFlowStepInfo } from "~/features/measurement-flow/hooks/use-flow-step-info";
import { teardownFlow } from "~/features/measurement-flow/services/flow-actions";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { useTranslation } from "~/shared/i18n";
import { requestMeasurementLocationPermission } from "~/shared/location/measurement-location";
import { showAlert } from "~/shared/ui/AlertDialog";

interface StartFlowArgs {
  experimentId: string;
  experimentLabel?: string;
  /** Loads the experiment's graph into the flow stores. */
  load: () => void;
}

/**
 * Starts a new flow and opens it over the tabs. A paused flow is never replaced
 * without asking: its answers exist only on this phone.
 */
export function useStartFlow() {
  const router = useRouter();
  const { t } = useTranslation(["measurementFlow", "common"]);
  // Re-entry guard: a second tap while the location request is pending would
  // start the flow twice.
  const isStartingRef = useRef(false);

  const begin = async ({ experimentId, experimentLabel, load }: StartFlowArgs) => {
    if (isStartingRef.current) return;
    isStartingRef.current = true;
    try {
      await requestMeasurementLocationPermission();
      if (useMeasurementFlowStore.getState().experimentId) teardownFlow();
      useFlowAnswersStore.getState().clearHistory();
      load();
      useMeasurementFlowStore.getState().setExperimentId(experimentId, experimentLabel);
      router.push("/measurement-flow");
    } finally {
      isStartingRef.current = false;
    }
  };

  return (args: StartFlowArgs) => {
    const paused = useMeasurementFlowStore.getState();
    if (!paused.experimentId) {
      void begin(args);
      return;
    }
    const { currentStep, totalSteps } = getFlowStepInfo();
    showAlert(
      t("measurementFlow:replacePaused.title"),
      t("measurementFlow:replacePaused.body", {
        label: paused.experimentLabel ?? t("measurementFlow:pausedFlow.untitled"),
        step: currentStep,
        total: totalSteps,
      }),
      [
        {
          text: t("measurementFlow:replacePaused.continue"),
          variant: "primary",
          onPress: () => router.push("/measurement-flow"),
        },
        {
          text: t("measurementFlow:replacePaused.discard"),
          variant: "destructive",
          onPress: () => void begin(args),
        },
        { text: t("common:cancel"), variant: "quiet" },
      ],
    );
  };
}
