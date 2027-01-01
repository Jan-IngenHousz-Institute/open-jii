import { Bluetooth, Usb } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import {
  mobileDevicePrimaryLabel,
  mobileDeviceSecondaryParts,
  presentMobileDevice,
} from "~/features/connection/services/mobile-device-presentation";
import { useTranslation } from "~/shared/i18n";
import { themeFonts } from "~/shared/theme/tokens.generated";
import type { Device } from "~/shared/types/device";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import type { DeviceIdentity } from "@repo/iot";

import { SensorCalibrationAction } from "./sensor-calibration-action";
import { SensorRegistrationAction } from "./sensor-registration-action";

interface ConnectedDeviceRowProps {
  device: Device;
  identity?: DeviceIdentity;
  // Battery is tracked for the Primary device only (see CONTEXT.md).
  batteryLevel?: number;
  onDisconnect: (device: Device) => void;
}

export function ConnectedDeviceRow({
  device,
  identity,
  batteryLevel,
  onDisconnect,
}: ConnectedDeviceRowProps) {
  const colors = useThemeColors();
  const { t } = useTranslation("connection");
  const Icon = device.type === "bluetooth-classic" ? Bluetooth : Usb;
  const presentation = presentMobileDevice(device, identity);
  const title = mobileDevicePrimaryLabel(presentation, t("identity.unknownDevice"));
  const reportedName = presentation.provenance === "name" ? presentation.primary : "";
  const secondary = mobileDeviceSecondaryParts(presentation, {
    measurementDevice: t("identity.measurementDevice"),
    identifier: (id) => t("identity.identifier", { id }),
  });
  secondary.push(
    batteryLevel != null
      ? t("deviceSheet.battery", { battery: batteryLevel })
      : t(
          device.type === "bluetooth-classic"
            ? "deviceSheet.connectedViaBluetooth"
            : "deviceSheet.connectedViaCable",
        ),
  );

  return (
    <View className="bg-muted border-border rounded-xl border p-3.5">
      <View className="flex-row items-center gap-3">
        <View
          className="h-12 w-12 items-center justify-center"
          style={{ borderRadius: 14, backgroundColor: colors.secondary }}
        >
          <Icon size={22} color={colors.secondaryForeground} />
        </View>
        <View className="min-w-0 flex-1">
          <Text
            className="text-foreground"
            style={{ fontFamily: themeFonts.bold, fontSize: 15 }}
            numberOfLines={1}
          >
            {title}
          </Text>
          <Text className="text-muted-foreground mt-0.5 text-[12px]" numberOfLines={1}>
            {secondary.join(" · ")}
          </Text>
        </View>
        <Button
          title={t("deviceSheet.disconnect")}
          variant="ghost"
          size="sm"
          onPress={() => onDisconnect(device)}
        />
      </View>
      <SensorRegistrationAction
        device={device}
        identity={identity}
        title={title}
        reportedName={reportedName}
      />
      <SensorCalibrationAction device={device} identity={identity} title={title} />
    </View>
  );
}
