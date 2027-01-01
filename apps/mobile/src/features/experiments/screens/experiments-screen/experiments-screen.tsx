import { RefreshCw } from "lucide-react-native";
import React from "react";
import { View, TouchableOpacity, Animated } from "react-native";
import { useExperimentMeasurements } from "~/features/experiments/hooks/use-experiment-measurements";
import { useExperiments } from "~/features/experiments/hooks/use-experiments";
import { useExperimentSelectionStore } from "~/features/experiments/stores/use-experiment-selection-store";
import { parseExperimentData } from "~/features/experiments/utils/parse-experiment-data";
import { useTranslation } from "~/shared/i18n";
import { Dropdown } from "~/shared/ui/Dropdown";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { ExperimentTables } from "./components";

export function ExperimentsScreen() {
  const { t } = useTranslation(["common", "experiments"]);
  const themeColors = useThemeColors();
  const rotateValue = React.useRef(new Animated.Value(0)).current;

  const { selectedExperimentId, setSelectedExperimentId } = useExperimentSelectionStore();

  const { data, isFetching, refetch } = useExperimentMeasurements(selectedExperimentId);
  const { experiments } = useExperiments();

  const parsedTables = data ? parseExperimentData(data) : [];

  React.useEffect(() => {
    if (isFetching) {
      const rotation = Animated.loop(
        Animated.timing(rotateValue, {
          toValue: 1,
          duration: 1000,
          useNativeDriver: true,
        }),
      );
      rotation.start();
      return () => rotation.stop();
    } else {
      rotateValue.setValue(0);
    }
  }, [isFetching, rotateValue]);

  const handleRefresh = () => {
    refetch();
  };

  return (
    <View className="bg-background flex-1 p-4">
      <View className="mb-6 flex-row items-center gap-3">
        <View className="flex-1">
          <Dropdown
            options={experiments}
            selectedValue={selectedExperimentId ?? undefined}
            onSelect={(experimentId) => setSelectedExperimentId(experimentId)}
            placeholder={t("experiments:screen.dropdownPlaceholder")}
          />
        </View>

        {selectedExperimentId && (
          <TouchableOpacity
            className="border-border bg-muted shadow-xs h-11 w-11 items-center justify-center rounded-lg border"
            onPress={handleRefresh}
            disabled={isFetching}
          >
            <Animated.View
              style={{
                transform: [
                  {
                    rotate: rotateValue.interpolate({
                      inputRange: [0, 1],
                      outputRange: ["0deg", "360deg"],
                    }),
                  },
                ],
              }}
            >
              <RefreshCw size={20} color={themeColors.foreground} />
            </Animated.View>
          </TouchableOpacity>
        )}
      </View>

      {selectedExperimentId ? (
        <View className="flex-1">
          <ExperimentTables tables={parsedTables} isLoading={isFetching} />
        </View>
      ) : (
        <View className="flex-1 items-center justify-center">
          <Text className="text-muted-foreground text-center text-base">
            {t("experiments:screen.emptySelection")}
          </Text>
        </View>
      )}
    </View>
  );
}
