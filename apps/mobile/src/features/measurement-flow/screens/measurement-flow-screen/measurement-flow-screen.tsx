import { useKeepAwake } from "expo-keep-awake";
import React from "react";
import { View } from "react-native";
import { ExitFlowSheet } from "~/features/measurement-flow/components/exit-flow-sheet";
import { FlowHeader } from "~/features/measurement-flow/components/flow-header";
import { useFlowBackHandler } from "~/features/measurement-flow/hooks/use-flow-back-handler";
import { useRequireActiveFlow } from "~/features/measurement-flow/hooks/use-require-active-flow";
import { useExitFlowSheetStore } from "~/features/measurement-flow/stores/use-exit-flow-sheet-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";

import { MeasurementFlowContainer } from "./components/measurement-flow-container";
import { NavigationButtons } from "./components/navigation-buttons";

export function MeasurementFlowScreen() {
  useKeepAwake();
  // Subscribe only to the field this screen renders against. The auto-pause
  // and back-handler hooks read the rest of the store via getState() so the
  // screen doesn't re-render on every flow tick (scanResult, currentFlowStep,
  // …) and cascade through MeasurementFlowContainer and its children.
  const experimentId = useMeasurementFlowStore((s) => s.experimentId);
  // Kept with the flow, so the name is there after a restart without a connection.
  const experimentLabel = useMeasurementFlowStore((s) => s.experimentLabel) ?? "";
  const openExitSheet = useExitFlowSheetStore((s) => s.open);

  const hasActiveFlow = !!experimentId;

  useFlowBackHandler(hasActiveFlow);
  useRequireActiveFlow();

  return (
    <View className="bg-background flex-1">
      {hasActiveFlow ? <FlowHeader title={experimentLabel} onExitPress={openExitSheet} /> : null}

      <View className="flex-1">
        <MeasurementFlowContainer />

        <NavigationButtons />
      </View>

      <ExitFlowSheet />
    </View>
  );
}
