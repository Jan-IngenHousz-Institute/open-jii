import { Bluetooth, RotateCw } from "lucide-react-native";
import React from "react";
import { Pressable, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export type DeviceChipState = "connected" | "last-known" | "never";

export interface DeviceChipProps {
  state: DeviceChipState;
  deviceName?: string;
  batteryLevel?: number;
  onPress: () => void;
}

// Presentational header chip; wire it with connection's useDeviceChip().
export function DeviceChip({ state, deviceName, batteryLevel, onPress }: DeviceChipProps) {
  const { t } = useTranslation("connection");
  const { statusStaleForeground } = useThemeColors();

  const baseClass = "mr-3 flex-row items-center gap-1.5 rounded-full border px-2.5";

  if (state === "connected") {
    return (
      <Pressable
        onPress={onPress}
        className={`${baseClass} bg-secondary border-border h-7`}
        accessibilityRole="button"
      >
        <View className="bg-status-active-foreground h-1.5 w-1.5 rounded-full" />
        <Text className="text-secondary-foreground text-[12px] font-semibold" numberOfLines={1}>
          {deviceName}
        </Text>
        {batteryLevel != null ? (
          <Text className="text-muted-foreground text-[12px]">{`${batteryLevel}%`}</Text>
        ) : null}
      </Pressable>
    );
  }

  const isLastKnown = state === "last-known";
  return (
    <Pressable
      onPress={onPress}
      className={`${baseClass} bg-status-stale border-status-stale-foreground/20 h-7`}
      accessibilityRole="button"
    >
      {isLastKnown ? (
        <RotateCw size={12} color={statusStaleForeground} />
      ) : (
        <Bluetooth size={12} color={statusStaleForeground} />
      )}
      <Text className="text-status-stale-foreground text-[12px] font-semibold">
        {isLastKnown ? t("chip.reconnect") : t("chip.connect")}
      </Text>
    </Pressable>
  );
}
