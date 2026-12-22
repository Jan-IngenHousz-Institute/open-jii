import { router } from "expo-router";
import React from "react";
import { View } from "react-native";
import { toast } from "sonner-native";
import { useMeasurements } from "~/features/recent-measurements/hooks/use-measurements";
import { createUnsavedMeasurementsExport } from "~/features/recent-measurements/services/export-measurements";
import {
  uploadFailureCategory,
  uploadFailureMessageKey,
} from "~/features/recent-measurements/utils/upload-failure-category";
import { getMeasurement } from "~/shared/db/measurements-storage";
import type { StoredMeasurement } from "~/shared/db/measurements-storage";
import { useTranslation } from "~/shared/i18n";
import { parseMeasurementTopic } from "~/shared/measurements/measurement-topic";
import { createLogger } from "~/shared/observability/logger";
import { Banner } from "~/shared/ui/Banner";
import { Button } from "~/shared/ui/Button";

const log = createLogger("failed-upload-panel");

interface Props {
  measurement: StoredMeasurement;
  reason: string | null;
  onDone: () => void;
}

/** Why this reading is still on the phone, and what the person can do about it. */
export function FailedUploadPanel({ measurement, reason, onDone }: Props) {
  const { t } = useTranslation(["common", "recentMeasurements"]);
  const { uploadOne } = useMeasurements();
  const { experimentId } = parseMeasurementTopic(measurement.data.topic);
  const exportLabel = t("recentMeasurements:failedPanel.export");
  const lostAccess = uploadFailureCategory(reason) === "permission";

  // Read again: the note can have changed since this sheet was opened.
  const exportReading = async () => {
    try {
      const stored = await getMeasurement(measurement.id);
      if (!stored) throw new Error("reading not found");
      await createUnsavedMeasurementsExport([stored.data], exportLabel)();
    } catch (error) {
      log.error("export failed", { err: (error as Error)?.message });
      toast.error(t("recentMeasurements:alerts.exportError"));
    }
  };

  const retry = () => {
    void uploadOne(measurement.id).catch(() =>
      toast.error(t("recentMeasurements:alerts.uploadMeasurementError")),
    );
    onDone();
  };

  const openExperiment = () => {
    onDone();
    router.push(`/discover/${experimentId}`);
  };

  return (
    <View className="mb-4 gap-2">
      <Banner
        variant="warning"
        title={t("recentMeasurements:failedPanel.title")}
        body={`${t(uploadFailureMessageKey(reason))} ${t("recentMeasurements:failedPanel.kept")}`}
      />
      <Button
        title={t("recentMeasurements:failedPanel.export")}
        variant="secondary"
        onPress={() => void exportReading()}
      />
      {lostAccess && experimentId ? (
        <Button
          title={t("recentMeasurements:failedPanel.openExperiment")}
          variant="secondary"
          onPress={openExperiment}
        />
      ) : null}
      <Button
        title={t("recentMeasurements:failedPanel.retry")}
        variant="secondary"
        onPress={retry}
      />
    </View>
  );
}
