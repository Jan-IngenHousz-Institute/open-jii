import { Trash2, UploadCloud } from "lucide-react-native";
import React from "react";
import { Pressable, View, useWindowDimensions } from "react-native";
import { useMeasurementCounts } from "~/features/recent-measurements/hooks/use-all-measurements";
import { useOutboxSnapshot } from "~/features/recent-measurements/hooks/use-outbox-state";
import { HeaderDeviceChip } from "~/shared/composition/header-device-chip";
import { useTranslation } from "~/shared/i18n";
import { HEADER_MAX_FONT_SCALE } from "~/shared/ui/header-font-scale";
import { useNarrowHeader } from "~/shared/ui/hooks/use-narrow-header";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface Props {
  onSyncAll: (unsyncedCount: number) => void;
  onDeleteAllSynced: (syncedCount: number) => void;
}

export function MeasurementsHeaderActions({ onSyncAll, onDeleteAllSynced }: Props) {
  // Subscribe to outbox progress AND counts here so settle-tick re-renders
  // are scoped to the header subtree, not the whole screen. See OJD-1470.
  const { count: uploadingCount, isUploading } = useOutboxSnapshot();
  const { syncedCount, unsyncedCount } = useMeasurementCounts();
  const colors = useThemeColors();
  const { t } = useTranslation(["common", "recentMeasurements"]);

  // This header also carries the two bulk actions.
  const narrow = useNarrowHeader();
  const { width, fontScale } = useWindowDimensions();
  const compact = narrow || width < 390 * Math.min(fontScale, HEADER_MAX_FONT_SCALE);

  const deleteDisabled = syncedCount === 0;
  const syncDisabled = unsyncedCount === 0 || isUploading;

  return (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => onDeleteAllSynced(syncedCount)}
        disabled={deleteDisabled}
        hitSlop={6}
        className="h-9 w-9 items-center justify-center rounded-full active:opacity-60"
        style={{ opacity: deleteDisabled ? 0.4 : 1 }}
        accessibilityRole="button"
        accessibilityLabel={t("recentMeasurements:toolbar.deleteAllSyncedAccessibilityLabel")}
        accessibilityHint={t("recentMeasurements:toolbar.deleteAllSyncedAccessibilityHint")}
      >
        <Trash2 size={22} color={colors.foreground} strokeWidth={1.8} />
      </Pressable>
      <View className="relative">
        <Pressable
          onPress={() => onSyncAll(unsyncedCount)}
          disabled={syncDisabled}
          hitSlop={6}
          className="h-9 w-9 items-center justify-center rounded-full active:opacity-60"
          style={{ opacity: syncDisabled ? 0.4 : 1 }}
          accessibilityRole="button"
          accessibilityLabel={t("recentMeasurements:toolbar.syncAllAccessibilityLabel")}
          accessibilityHint={t("recentMeasurements:toolbar.syncAllAccessibilityHint")}
        >
          <UploadCloud size={22} color={colors.foreground} strokeWidth={1.8} />
        </Pressable>
        {uploadingCount > 0 && (
          <View className="bg-primary absolute -right-0.5 -top-0.5 h-[18px] min-w-[18px] items-center justify-center rounded-full px-1">
            <Text
              className="text-primary-foreground text-center text-[10px] font-semibold"
              maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
            >
              {uploadingCount}
            </Text>
          </View>
        )}
      </View>
      <HeaderDeviceChip compact={compact} />
    </View>
  );
}
