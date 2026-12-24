import { useCallback } from "react";
import { toast } from "sonner-native";
import { useMeasurements } from "~/features/recent-measurements/hooks/use-measurements";
import type { StoredMeasurement } from "~/shared/db/measurements-storage";
import { useTranslation } from "~/shared/i18n";

export function useSaveMeasurementComment() {
  const { updateMeasurementComment } = useMeasurements();
  const { t } = useTranslation("recentMeasurements");

  return useCallback(
    async (m: StoredMeasurement, text: string) => {
      try {
        await updateMeasurementComment(m.id, m.data, text);
      } catch (err) {
        // Rethrown so the comment modal stays open (it only closes once the save
        // resolves) instead of losing the edit.
        toast.error(t("recentMeasurements:alerts.commentSaveError"));
        throw err;
      }
    },
    [updateMeasurementComment, t],
  );
}
