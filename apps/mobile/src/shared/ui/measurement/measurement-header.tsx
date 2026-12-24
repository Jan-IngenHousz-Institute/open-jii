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
  const { t } = useTranslation("measurementFlow");

  return (
    <View className="bg-muted border-border flex-row items-center justify-between border-b px-4 py-3">
      <View className="flex-1">
        <View className="mb-1 flex-row items-center">
          <FlaskConical size={20} color={colors.primary} />
          <Text className="text-foreground ml-2 text-xl font-bold">
            {t("measurementFlow:result.header.title")}
          </Text>
        </View>

        {timestamp && (
          <View className="mb-1 flex-row items-center">
            <Calendar size={14} color={colors.primary} />
            <Text className="text-muted-foreground ml-1 text-xs">
              {formatIsoDateString(timestamp)}
            </Text>
          </View>
        )}

        {experimentName && (
          <Text className="text-foreground text-sm font-medium">{experimentName}</Text>
        )}
      </View>

      <TouchableOpacity
        className="bg-card ml-3 h-10 w-10 items-center justify-center rounded-full"
        onPress={onClose}
        activeOpacity={0.7}
      >
        <X size={20} color={colors.primary} />
      </TouchableOpacity>
    </View>
  );
}
