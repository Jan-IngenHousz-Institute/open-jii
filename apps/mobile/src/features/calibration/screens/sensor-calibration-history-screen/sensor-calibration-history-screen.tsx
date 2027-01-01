import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import React, { useLayoutEffect } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { CalibrationScreenUnread } from "~/features/calibration/components/calibration-screen-unread";
import { useSensorCalibrationHistory } from "~/features/calibration/hooks/use-sensor-calibration-history";
import { useTranslation } from "~/shared/i18n";
import { Card } from "~/shared/ui/Card";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import type { CalibrationRun } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationInForceCard } from "./components/calibration-in-force-card";
import { CalibrationRunRow } from "./components/calibration-run-row";

/** The calibration in force on a sensor and every run on record, each opening to its report. */
export function SensorCalibrationHistoryScreen() {
  const { deviceId } = useLocalSearchParams<{ deviceId: string }>();
  const navigation = useNavigation();
  const router = useRouter();
  const themeColors = useThemeColors();
  const { t } = useTranslation("calibration");
  const { sensor, active, runs, names, isLoading, isError, isOffline, retry } =
    useSensorCalibrationHistory(deviceId);

  useLayoutEffect(() => {
    navigation.setOptions({ title: sensor?.name ?? t("history.title") });
  }, [navigation, sensor?.name, t]);

  function openReport(runId: string) {
    router.push({ pathname: "/calibration/report/[runId]", params: { runId } });
  }

  function renderRun(run: CalibrationRun) {
    return (
      <CalibrationRunRow
        key={run.id}
        run={run}
        name={names.get(run.definitionId)}
        onPress={() => openReport(run.id)}
      />
    );
  }

  if (isOffline) {
    return <CalibrationScreenUnread message={t("history.offline")} />;
  }
  if (isError) {
    return <CalibrationScreenUnread message={t("history.loadFailed")} onRetry={retry} />;
  }

  if (isLoading) {
    return (
      <View className="flex-1 items-center py-16">
        <ActivityIndicator size="large" color={themeColors.primary} />
      </View>
    );
  }

  const hasRuns = (runs ?? []).length > 0;

  return (
    <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <CalibrationInForceCard active={active ?? null} />
      <Text className="text-foreground mt-4 text-[15px] font-bold">{t("history.runs")}</Text>
      {hasRuns ? (
        (runs ?? []).map(renderRun)
      ) : (
        <Card>
          <Text className="text-muted-foreground text-[13px]">{t("history.noRuns")}</Text>
        </Card>
      )}
    </ScrollView>
  );
}
