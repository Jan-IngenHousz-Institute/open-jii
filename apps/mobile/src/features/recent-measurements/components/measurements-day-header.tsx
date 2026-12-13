import React, { memo } from "react";
import { Text, View } from "react-native";
import type { MeasurementDaySection } from "~/features/recent-measurements/utils/group-measurements-by-day";
import { useTranslation } from "~/shared/i18n";

interface Props {
  section: MeasurementDaySection;
}

export const MeasurementsDayHeader = memo(function MeasurementsDayHeader({ section }: Props) {
  const { t } = useTranslation(["recentMeasurements"]);
  const i18nKey =
    section.kind === "today"
      ? "recentMeasurements:sectionHeader.today"
      : section.kind === "yesterday"
        ? "recentMeasurements:sectionHeader.yesterday"
        : "recentMeasurements:sectionHeader.other";
  return (
    <View className="bg-background px-4 pt-3 pb-1.5">
      <Text
        className="text-[12px] font-bold text-muted-body uppercase"
        style={{ letterSpacing: 0.6 }}
      >
        {t(i18nKey, { date: section.dateLabel })}
      </Text>
    </View>
  );
});
