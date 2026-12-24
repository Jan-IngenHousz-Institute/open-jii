import { clsx } from "clsx";
import { Check } from "lucide-react-native";
import React from "react";
import { Pressable } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { FLAG_TYPE_LABELS } from "~/shared/measurements/measurement-annotations";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Sheet } from "~/shared/ui/sheet";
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

  return (
    <Sheet visible={visible} onClose={onCancel} title={t("recentMeasurements:flagModal.title")}>
      {FLAG_VALUES.map((value) => (
        <Pressable
          key={value}
          accessibilityRole="radio"
          accessibilityState={{ checked: selected === value }}
          onPress={() => onSelect(value)}
          className={clsx(
            "min-h-12 flex-row items-center justify-between rounded-xl px-4 py-3 active:opacity-70",
            selected === value ? "bg-muted" : "",
          )}
        >
          <Text className="text-foreground text-base">
            {t(`recentMeasurements:flagType.${value}`)}
          </Text>
          {selected === value && <Check size={18} color={colors.foreground} />}
        </Pressable>
      ))}

      {selected && (
        <Pressable
          onPress={() => onSelect(null)}
          accessibilityRole="button"
          className="min-h-12 items-center justify-center active:opacity-70"
        >
          <Text className="text-muted-foreground text-sm">
            {t("recentMeasurements:flagModal.removeFlag")}
          </Text>
        </Pressable>
      )}
    </Sheet>
  );
}
