import React, { memo } from "react";
import { ActivityIndicator, View } from "react-native";
import type { MeasurementFilter } from "~/features/recent-measurements/hooks/use-all-measurements";
import { ReadingsError } from "~/shared/composition/readings-error";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface Props {
  filter: MeasurementFilter;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}

export const MeasurementsListEmpty = memo(function MeasurementsListEmpty({
  filter,
  isLoading,
  isError,
  onRetry,
}: Props) {
  const { t } = useTranslation(["common", "recentMeasurements"]);
  const colors = useThemeColors();
  if (isError) return <ReadingsError onRetry={onRetry} />;
  if (isLoading) {
    return (
      <View className="items-center py-12">
        <ActivityIndicator
          accessibilityLabel={t("common:loading")}
          color={colors.mutedForeground}
        />
      </View>
    );
  }
  const hintKey =
    filter === "all"
      ? "recentMeasurements:list.emptyHintAll"
      : filter === "synced"
        ? "recentMeasurements:list.emptyHintSynced"
        : "recentMeasurements:list.emptyHintUnsynced";
  return (
    <View className="items-center px-[22px] py-12">
      <Text className="text-foreground text-center text-xl font-semibold">
        {t("recentMeasurements:list.emptyTitle")}
      </Text>
      <Text className="text-muted-foreground mt-2 text-center">{t(hintKey)}</Text>
    </View>
  );
});
