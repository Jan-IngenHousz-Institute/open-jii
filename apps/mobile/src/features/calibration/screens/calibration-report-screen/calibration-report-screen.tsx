import { useLocalSearchParams, useNavigation } from "expo-router";
import React, { useLayoutEffect } from "react";
import { ActivityIndicator, ScrollView, View } from "react-native";
import { CalibrationBlockCard } from "~/features/calibration/components/calibration-block-card";
import { CalibrationRunStatusTag } from "~/features/calibration/components/calibration-run-status-tag";
import { CalibrationScreenUnread } from "~/features/calibration/components/calibration-screen-unread";
import { useCalibrationReport } from "~/features/calibration/hooks/use-calibration-report";
import { useTranslation } from "~/shared/i18n";
import { Card } from "~/shared/ui/Card";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import type {
  CalibrationBlock,
  CalibrationWrite,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { CalibrationReportFact } from "./components/calibration-report-fact";
import { CalibrationWriteRecord } from "./components/calibration-write-record";

/** One run as the record holds it: what ran, on which firmware, its fit and every write. */
export function CalibrationReportScreen() {
  const { runId } = useLocalSearchParams<{ runId: string }>();
  const navigation = useNavigation();
  const themeColors = useThemeColors();
  const { t } = useTranslation("calibration");
  const { run, calibration, definitionName, isLoading, isError, isOffline, retry } =
    useCalibrationReport(runId);

  useLayoutEffect(() => {
    navigation.setOptions({ title: t("report.title") });
  }, [navigation, t]);

  if (isOffline) {
    return <CalibrationScreenUnread message={t("report.offline")} />;
  }
  if (isError) {
    return <CalibrationScreenUnread message={t("report.loadFailed")} onRetry={retry} />;
  }

  if (isLoading || run === undefined) {
    return (
      <View className="flex-1 items-center py-16">
        <ActivityIndicator size="large" color={themeColors.primary} />
      </View>
    );
  }

  const series = Object.values(run.payload ?? {});
  const readings = series.reduce((total, rows) => total + rows.length, 0);
  const version =
    run.definitionVersion === null ? t("report.testRun") : String(run.definitionVersion);
  const writes = calibration?.writes ?? [];

  function renderWrite(write: CalibrationWrite) {
    return <CalibrationWriteRecord key={write.id} write={write} />;
  }

  function renderBlock([name, block]: [string, CalibrationBlock]) {
    return <CalibrationBlockCard key={name} name={name} block={block} />;
  }

  return (
    <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
      <Card className="gap-2">
        <View className="flex-row">
          <CalibrationRunStatusTag status={run.status} />
        </View>
        <CalibrationReportFact
          label={t("report.calibration")}
          value={definitionName ?? t("report.unknown")}
        />
        <CalibrationReportFact label={t("report.version")} value={version} />
        <CalibrationReportFact
          label={t("report.firmware")}
          value={run.firmwareVersion ?? t("report.unknown")}
        />
        <CalibrationReportFact
          label={t("report.runBy")}
          value={run.requestedByName ?? t("report.unknown")}
        />
        {run.reviewedByName === null ? null : (
          <CalibrationReportFact label={t("report.reviewedBy")} value={run.reviewedByName} />
        )}
        <Text className="text-muted-foreground text-[12px]">
          {t("report.readings", { count: readings, series: series.length })}
        </Text>
      </Card>
      {Object.entries(run.blocks ?? {}).map(renderBlock)}
      <Text className="text-foreground mt-4 text-[15px] font-bold">{t("report.writes")}</Text>
      {writes.length === 0 ? (
        <Text className="text-muted-foreground mt-1 text-[13px]">{t("report.noWrites")}</Text>
      ) : (
        writes.map(renderWrite)
      )}
    </ScrollView>
  );
}
