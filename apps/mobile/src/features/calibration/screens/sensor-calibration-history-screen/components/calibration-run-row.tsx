import { ChevronRight } from "lucide-react-native";
import { DateTime } from "luxon";
import React from "react";
import { Pressable, View } from "react-native";
import { CalibrationRunStatusTag } from "~/features/calibration/components/calibration-run-status-tag";
import { useTranslation } from "~/shared/i18n";
import { luxonLocale } from "~/shared/i18n/luxon-locale";
import { Tag } from "~/shared/ui/Tag";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import type { CalibrationRun } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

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

  // A run of a draft holds no version, and nobody can approve it.
  const isTestRun = run.definitionVersionId === null;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="bg-card border-border mt-2 flex-row items-center gap-3 rounded-xl border p-3.5"
    >
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-foreground text-[14px] font-bold" numberOfLines={2}>
          {name ?? t("report.calibration")}
        </Text>
        <Text className="text-muted-foreground text-[12px]">{startedAt}</Text>
      </View>
      <View className="items-end gap-1">
        <CalibrationRunStatusTag status={run.status} />
        {isTestRun ? <Tag variant="default">{t("history.testRun")}</Tag> : null}
      </View>
      <ChevronRight size={18} color={themeColors.mutedForeground} />
    </Pressable>
  );
}
