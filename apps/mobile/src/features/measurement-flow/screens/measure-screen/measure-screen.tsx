import React from "react";
import { View } from "react-native";
import { JoinCard } from "~/shared/composition/join-card";
import { PausedFlowCard } from "~/shared/composition/paused-flow-card";

import { ExperimentList } from "./components/experiment-list";

export function MeasureScreen() {
  return (
    <View className="bg-background flex-1">
      <ExperimentList
        header={
          <>
            <PausedFlowCard />
            <JoinCard />
          </>
        }
      />
    </View>
  );
}
