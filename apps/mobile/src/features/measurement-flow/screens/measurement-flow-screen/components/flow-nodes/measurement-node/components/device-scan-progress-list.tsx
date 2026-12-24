import { Check, CircleAlert } from "lucide-react-native";
import React from "react";
import { ActivityIndicator, View } from "react-native";
import type { DeviceScanState } from "~/features/connection/hooks/use-multi-scanner";
import {
  mobileDevicePrimaryLabel,
  presentMobileDevice,
} from "~/features/connection/services/mobile-device-presentation";
import { useTranslation } from "~/shared/i18n";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface DeviceScanProgressListProps {
  deviceStates: DeviceScanState[];
  now?: number;
}

export function DeviceScanProgressList({
  deviceStates,
  now = Date.now(),
}: DeviceScanProgressListProps) {
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  return (
    <View className="w-full gap-2">
      {deviceStates.map(({ device, identity, status, timing, receiving, startedAt }) => {
        const presentation = presentMobileDevice(device, identity);
        const label = mobileDevicePrimaryLabel(
          presentation,
          t("connection:identity.unknownDevice"),
        );
        return (
          <View
            key={device.id}
            className="border-border bg-card flex-row items-center gap-3 rounded-xl border px-3.5 py-2.5"
          >
            <Text className="text-foreground flex-1 text-sm font-semibold" numberOfLines={1}>
              {label}
            </Text>
            {status === "scanning" && (
              <View className="max-w-[55%] items-end">
                {startedAt !== undefined && (
                  <Text className="text-muted-foreground text-xs">
                    {t("measurementFlow:measurementNode.scanning.elapsed", {
                      elapsed: Math.max(0, Math.floor((now - startedAt) / 1000)) + " s",
                    })}
                  </Text>
                )}
                {timing && (
                  <Text className="text-muted-foreground text-xs">
                    {t(
                      timing.partial
                        ? "measurementFlow:measurementNode.scanning.subtotal"
                        : "measurementFlow:measurementNode.scanning.scheduled",
                      { ms: timing.totalMs },
                    )}
                  </Text>
                )}
                {receiving && (
                  <Text className="text-muted-foreground text-xs">
                    {t("measurementFlow:measurementNode.scanning.receiving")}
                  </Text>
                )}
              </View>
            )}
            {status === "scanning" ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : status === "done" ? (
              <View className="flex-row items-center gap-1.5">
                <Check size={16} color={colors.primary} />
                <Text className="text-muted-foreground text-xs">
                  {t("measurementFlow:measurementNode.multiScan.deviceDone")}
                </Text>
              </View>
            ) : status === "error" ? (
              <View className="flex-row items-center gap-1.5">
                <CircleAlert size={16} color={colors.destructive} />
                <Text className="text-muted-foreground text-xs">
                  {t("measurementFlow:measurementNode.multiScan.deviceFailed")}
                </Text>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
