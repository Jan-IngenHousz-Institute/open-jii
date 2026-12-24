import { Bluetooth, Usb } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import {
  mobileDevicePrimaryLabel,
  mobileDeviceSecondaryParts,
  presentMobileDevice,
} from "~/features/connection/services/mobile-device-presentation";
import { useTranslation } from "~/shared/i18n";
import type { Device } from "~/shared/types/device";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

import type { DeviceIdentity } from "@repo/iot";

import { DeviceRow } from "./device-row";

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
    <View className="py-2">
      <DeviceRow
        icon={
          <View className="w-6 items-center">
            <Icon size={22} color={colors.primary} />
          </View>
        }
        title={title}
        subtitle={secondary.join(" · ")}
        action={
          <Button
            title={t("deviceSheet.disconnect")}
            variant="quiet"
            size="sm"
            onPress={() => onDisconnect(device)}
          />
        }
      />
    </View>
  );
}
