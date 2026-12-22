import React, { memo } from "react";
import { View } from "react-native";
import type { MeasurementFilter } from "~/features/recent-measurements/hooks/use-all-measurements";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

interface Props {
  filter: MeasurementFilter;
}

export const MeasurementsListEmpty = memo(function MeasurementsListEmpty({ filter }: Props) {
  const { t } = useTranslation(["recentMeasurements"]);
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
