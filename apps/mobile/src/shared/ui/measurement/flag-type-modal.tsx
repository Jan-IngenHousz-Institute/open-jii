import { BottomSheetModal, BottomSheetView } from "@gorhom/bottom-sheet";
import { clsx } from "clsx";
import { Check, X } from "lucide-react-native";
import React from "react";
import { TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "~/shared/i18n";
import { FLAG_TYPE_LABELS } from "~/shared/measurements/measurement-annotations";
import { useBottomSheetController } from "~/shared/ui/hooks/use-bottom-sheet-controller";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import type { ExperimentAnnotationFlagType } from "@repo/api/domains/experiment/data-annotations/experiment-data-annotations.schema";

const FLAG_VALUES = Object.keys(FLAG_TYPE_LABELS) as ExperimentAnnotationFlagType[];

interface FlagTypeModalProps {
  visible: boolean;
  selected: ExperimentAnnotationFlagType | null;
  onSelect: (flagType: ExperimentAnnotationFlagType | null) => void;
  onCancel: () => void;
}

export function FlagTypeModal({ visible, selected, onSelect, onCancel }: FlagTypeModalProps) {
  const colors = useThemeColors();
  const { t } = useTranslation(["common", "recentMeasurements"]);
  const { sheetRef, renderBackdrop } = useBottomSheetController({ visible });
  const insets = useSafeAreaInsets();

  return (
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      backdropComponent={renderBackdrop}
      onDismiss={onCancel}
      handleIndicatorStyle={{ backgroundColor: colors.mutedForeground }}
      backgroundStyle={{ backgroundColor: colors.card }}
      stackBehavior="push"
    >
      <BottomSheetView className="gap-2 px-4" style={{ paddingBottom: insets.bottom + 16 }}>
        <View className="flex-row items-center justify-between pb-2">
          <Text className="text-foreground text-lg font-bold">
            {t("recentMeasurements:flagModal.title")}
          </Text>
          <TouchableOpacity onPress={onCancel} className="p-1">
            <X size={24} color={colors.foreground} />
          </TouchableOpacity>
        </View>

        {FLAG_VALUES.map((value) => (
          <TouchableOpacity
            key={value}
            onPress={() => onSelect(value)}
            className={clsx(
              "flex-row items-center justify-between rounded-xl px-4 py-3",
              selected === value ? "bg-muted" : "",
            )}
            activeOpacity={0.7}
          >
            <Text className="text-foreground text-base">
              {t(`recentMeasurements:flagType.${value}`)}
            </Text>
            {selected === value && <Check size={18} color={colors.foreground} />}
          </TouchableOpacity>
        ))}

        {selected && (
          <TouchableOpacity
            onPress={() => onSelect(null)}
            className="mt-1 items-center py-2"
            activeOpacity={0.7}
          >
            <Text className="text-muted-foreground text-sm">
              {t("recentMeasurements:flagModal.removeFlag")}
            </Text>
          </TouchableOpacity>
        )}
      </BottomSheetView>
    </BottomSheetModal>
  );
}
