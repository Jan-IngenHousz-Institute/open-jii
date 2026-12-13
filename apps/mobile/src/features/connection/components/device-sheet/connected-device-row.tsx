import { Bluetooth, Usb } from "lucide-react-native";
import React from "react";
import { Text, View } from "react-native";
import {
  mobileDevicePrimaryLabel,
  mobileDeviceSecondaryParts,
  presentMobileDevice,
} from "~/features/connection/services/mobile-device-presentation";
import { colors } from "~/shared/constants/colors";
import { useTranslation } from "~/shared/i18n";
import type { Device } from "~/shared/types/device";
import { Button } from "~/shared/ui/Button";

import type { DeviceIdentity } from "@repo/iot";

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
    <View className="rounded-2xl border border-jii-mint bg-jii-mint-light p-3.5">
      <View className="flex-row items-center gap-3">
        <View
          className="h-12 w-12 items-center justify-center"
          style={{ borderRadius: 14, backgroundColor: colors.jii.mint }}
        >
          <Icon size={22} color={colors.jii.darkGreen} />
        </View>
        <View className="min-w-0 flex-1">
          <Text
            className="text-on-surface"
            style={{ fontFamily: "Poppins-Bold", fontSize: 15 }}
            numberOfLines={1}
          >
            {title}
          </Text>
          <Text className="mt-0.5 text-[12px] text-muted-body" numberOfLines={1}>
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
    </View>
  );
}
