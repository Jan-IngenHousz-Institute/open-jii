import { Bluetooth, RotateCw } from "lucide-react-native";
import React from "react";
import { Pressable, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { cn } from "~/shared/ui/cn";
import { HEADER_MAX_FONT_SCALE } from "~/shared/ui/header-font-scale";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export type DeviceChipState = "connected" | "last-known" | "never";

export interface DeviceChipProps {
  state: DeviceChipState;
  deviceName?: string;
  batteryLevel?: number;
  onPress: () => void;
  /** Over a photo: dark ground and light text in both modes. */
  onPicture?: boolean;
  /** Only the state and the battery, for a narrow header; the name is still read out. */
  compact?: boolean;
}

// Presentational header chip; wire it with connection's useDeviceChip().
export function DeviceChip({
  state,
  deviceName,
  batteryLevel,
  onPress,
  onPicture,
  compact,
}: DeviceChipProps) {
  const { t } = useTranslation("connection");
  const { statusStaleForeground, brandChromeForeground, secondaryForeground } = useThemeColors();

  const baseClass = "mr-3 flex-row items-center gap-1.5 rounded-full border px-2.5";

  if (state === "connected") {
    return (
      <Pressable
        onPress={onPress}
        className={cn(
          baseClass,
          "h-7",
          onPicture
            ? "bg-brand-chrome/80 border-brand-chrome-border"
            : "bg-secondary border-primary/15",
        )}
        accessibilityRole="button"
        accessibilityLabel={[deviceName, batteryLevel != null ? `${batteryLevel}%` : null]
          .filter(Boolean)
          .join(", ")}
        hitSlop={10}
      >
        <View
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            onPicture ? "bg-brand-accent" : "bg-status-active-foreground",
          )}
        />
        {compact ? (
          batteryLevel == null ? (
            <Bluetooth size={12} color={onPicture ? brandChromeForeground : secondaryForeground} />
          ) : null
        ) : (
          <Text
            className={cn(
              "text-[12px] font-semibold",
              onPicture ? "text-brand-chrome-foreground" : "text-secondary-foreground",
            )}
            numberOfLines={1}
            maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
          >
            {deviceName}
          </Text>
        )}
        {batteryLevel != null ? (
          <Text
            className={cn(
              "text-[12px]",
              onPicture ? "text-brand-chrome-foreground" : "text-muted-foreground",
            )}
            maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
          >{`${batteryLevel}%`}</Text>
        ) : null}
      </Pressable>
    );
  }

  const isLastKnown = state === "last-known";
  const action = isLastKnown ? t("chip.reconnect") : t("chip.connect");
  return (
    <Pressable
      onPress={onPress}
      className={`${baseClass} bg-status-stale border-status-stale-foreground/30 h-7`}
      accessibilityRole="button"
      accessibilityLabel={action}
      hitSlop={10}
    >
      {isLastKnown ? (
        <RotateCw size={12} color={statusStaleForeground} />
      ) : (
        <Bluetooth size={12} color={statusStaleForeground} />
      )}
      {compact ? null : (
        <Text
          className="text-status-stale-foreground text-[12px] font-semibold"
          maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
        >
          {action}
        </Text>
      )}
    </Pressable>
  );
}
