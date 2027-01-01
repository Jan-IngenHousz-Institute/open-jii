import { Check, CircleAlert } from "lucide-react-native";
import React from "react";
import { ActivityIndicator, View } from "react-native";
import type { DeviceScanState } from "~/features/connection/hooks/use-multi-scanner";
import {
  mobileDevicePrimaryLabel,
  presentMobileDevice,
} from "~/features/connection/services/mobile-device-presentation";
import { useTranslation } from "~/shared/i18n";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

const NOTE = "text-muted-foreground text-[15px] tabular-nums";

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
    <View className="w-full">
      {deviceStates.map(({ device, identity, status, receiving, startedAt }, index) => {
        const presentation = presentMobileDevice(device, identity);
        const label = mobileDevicePrimaryLabel(
          presentation,
          t("connection:identity.unknownDevice"),
        );
        return (
          <View
            key={device.id}
            className={cn(
              "border-border flex-row items-center gap-3 py-3",
              index < deviceStates.length - 1 && "border-b",
            )}
          >
            <View className="min-w-0 flex-1">
              <Text className="text-foreground text-[18px] font-semibold" numberOfLines={2}>
                {label}
              </Text>
              {status === "scanning" && startedAt !== undefined && (
                <Text className={NOTE}>
                  {t("measurementFlow:measurementNode.scanning.elapsed", {
                    elapsed: Math.max(0, Math.floor((now - startedAt) / 1000)) + " s",
                  })}
                </Text>
              )}
              {status === "scanning" && receiving && (
                <Text className={NOTE}>
                  {t("measurementFlow:measurementNode.scanning.receiving")}
                </Text>
              )}
              {status === "done" && (
                <Text className={NOTE}>
                  {t("measurementFlow:measurementNode.multiScan.deviceDone")}
                </Text>
              )}
              {status === "error" && (
                <Text className={NOTE}>
                  {t("measurementFlow:measurementNode.multiScan.deviceFailed")}
                </Text>
              )}
            </View>
            {status === "scanning" && <ActivityIndicator size="small" color={colors.primary} />}
            {status === "done" && <Check size={20} color={colors.primary} />}
            {status === "error" && <CircleAlert size={20} color={colors.destructive} />}
          </View>
        );
      })}
    </View>
  );
}
