import { clsx } from "clsx";
import { Calendar, FlaskConical, X } from "lucide-react-native";
import React from "react";
import { TouchableOpacity, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { formatIsoDateString } from "~/shared/time/format-iso-date-string";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface MeasurementHeaderProps {
  timestamp?: string;
  experimentName?: string;
  onClose: () => void;
}

export function MeasurementHeader({ timestamp, experimentName, onClose }: MeasurementHeaderProps) {
  const colors = useThemeColors();
  const { t } = useTranslation(["measurementFlow", "common"]);

  return (
    <View
      className={clsx(
        "flex-row items-center justify-between border-b px-[22px] py-3",
        "bg-background",
        "border-border",
      )}
    >
      <View className="flex-1">
        <View className="mb-1 flex-row items-center">
          <FlaskConical size={20} color={colors.primary} />
          <Text className="text-foreground ml-2 shrink text-xl font-semibold">
            {t("measurementFlow:result.header.title")}
          </Text>
        </View>

        {timestamp && (
          <View className="mb-1 flex-row items-center">
            <Calendar size={14} color={colors.primary} />
            <Text className="text-muted-foreground ml-1 shrink text-sm">
              {formatIsoDateString(timestamp)}
            </Text>
          </View>
        )}

        {experimentName && (
          <Text className="text-foreground text-sm font-medium">{experimentName}</Text>
        )}
      </View>

      <TouchableOpacity
        className="bg-card ml-3 h-12 w-12 items-center justify-center rounded-full"
        accessibilityRole="button"
        accessibilityLabel={t("common:close")}
        onPress={onClose}
        activeOpacity={0.7}
      >
        <X size={20} color={colors.primary} />
      </TouchableOpacity>
    </View>
  );
}
