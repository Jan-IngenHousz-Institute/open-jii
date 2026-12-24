import { Trash2, UploadCloud } from "lucide-react-native";
import React from "react";
import { Pressable, View } from "react-native";
import { useDeviceChip } from "~/features/connection/hooks/use-device-chip";
import { useMeasurementCounts } from "~/features/recent-measurements/hooks/use-all-measurements";
import { useOutboxSnapshot } from "~/features/recent-measurements/hooks/use-outbox-state";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";
import { DeviceChip } from "~/shared/ui/widgets/device-chip";

interface Props {
  onSyncAll: (unsyncedCount: number) => void;
  onDeleteAllSynced: (syncedCount: number) => void;
}

// Wired locally so the device/battery subscriptions re-render only the
// chip, not the enclosing header/layout.
function HeaderDeviceChip() {
  return <DeviceChip {...useDeviceChip()} />;
}

export function MeasurementsHeaderActions({ onSyncAll, onDeleteAllSynced }: Props) {
  // Subscribe to outbox progress AND counts here so settle-tick re-renders
  // are scoped to the header subtree, not the whole screen. See OJD-1470.
  const { count: uploadingCount, isUploading } = useOutboxSnapshot();
  const { syncedCount, unsyncedCount } = useMeasurementCounts();
  const colors = useThemeColors();
  const { t } = useTranslation(["common", "recentMeasurements"]);

  const deleteDisabled = syncedCount === 0;
  const syncDisabled = unsyncedCount === 0 || isUploading;

  return (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => onDeleteAllSynced(syncedCount)}
        disabled={deleteDisabled}
        hitSlop={6}
        className="bg-secondary h-9 w-9 items-center justify-center rounded-full"
        style={{ opacity: deleteDisabled ? 0.4 : 1 }}
        accessibilityRole="button"
        accessibilityLabel={t("recentMeasurements:toolbar.deleteAllSyncedAccessibilityLabel")}
        accessibilityHint={t("recentMeasurements:toolbar.deleteAllSyncedAccessibilityHint")}
      >
        <Trash2 size={18} color={colors.primary} strokeWidth={1.8} />
      </Pressable>
      <View className="relative">
        <Pressable
          onPress={() => onSyncAll(unsyncedCount)}
          disabled={syncDisabled}
          hitSlop={6}
          className="bg-secondary h-9 w-9 items-center justify-center rounded-full"
          style={{ opacity: syncDisabled ? 0.4 : 1 }}
          accessibilityRole="button"
          accessibilityLabel={t("recentMeasurements:toolbar.syncAllAccessibilityLabel")}
          accessibilityHint={t("recentMeasurements:toolbar.syncAllAccessibilityHint")}
        >
          <UploadCloud size={18} color={colors.primary} strokeWidth={1.8} />
        </Pressable>
        {uploadingCount > 0 && (
          <View
            className="absolute -right-0.5 -top-0.5 min-w-[18px] items-center justify-center rounded-full px-1"
            style={{ backgroundColor: colors.statusPublishedForeground, height: 18 }}
          >
            <Text className="text-status-published text-center text-[10px] font-bold">
              {uploadingCount}
            </Text>
          </View>
        )}
      </View>
      <HeaderDeviceChip />
    </View>
  );
}
