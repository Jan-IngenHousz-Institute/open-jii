import { ChevronRight } from "lucide-react-native";
import { DateTime } from "luxon";
import React from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { luxonLocale } from "~/shared/i18n/luxon-locale";
import { Tag } from "~/shared/ui/Tag";
import type { TagVariant } from "~/shared/ui/Tag";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

import type {
  CalibrationRun,
  CalibrationRunStatus,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

const STATUS_TAG: Record<CalibrationRunStatus, TagVariant> = {
  running: "queued",
  computed: "default",
  compute_failed: "failed",
  error: "failed",
  approved: "synced",
  rejected: "failed",
};

interface CalibrationRunRowProps {
  run: CalibrationRun;
  /** The calibration's name, once the list naming it has answered. */
  name: string | undefined;
  onPress: () => void;
}

export function CalibrationRunRow({ run, name, onPress }: CalibrationRunRowProps) {
  const { t, i18n } = useTranslation("calibration");
  const themeColors = useThemeColors();
  const startedAt = DateTime.fromISO(run.createdAt)
    .setLocale(luxonLocale(i18n.language))
    .toLocaleString(DateTime.DATETIME_MED);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="bg-card border-border mt-2 flex-row items-center gap-3 rounded-xl border p-3.5"
    >
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-on-surface text-[14px] font-bold" numberOfLines={2}>
          {name ?? t("report.calibration")}
        </Text>
        <Text className="text-muted-body text-[12px]">{startedAt}</Text>
      </View>
      <Tag variant={STATUS_TAG[run.status]}>{t(`history.status.${run.status}`)}</Tag>
      <ChevronRight size={18} color={themeColors.inactive} />
    </Pressable>
  );
}
