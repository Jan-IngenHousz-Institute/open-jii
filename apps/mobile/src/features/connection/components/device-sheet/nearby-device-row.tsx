import { Bluetooth, Radio, Usb } from "lucide-react-native";
import React from "react";
import { ActivityIndicator, View } from "react-native";
import {
  mobileDevicePrimaryLabel,
  mobileDeviceSecondaryParts,
  presentMobileDevice,
} from "~/features/connection/services/mobile-device-presentation";
import { useTranslation } from "~/shared/i18n";
import type { Device } from "~/shared/types/device";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

import { DeviceRow } from "./device-row";

function pickIcon(device: Device, size: number, color: string) {
  if (device.type === "usb") return <Usb size={size} color={color} />;
  if (device.type === "bluetooth-classic") return <Bluetooth size={size} color={color} />;
  return <Radio size={size} color={color} />;
}

function signalKey(
  rssi: number | undefined,
): "signalStrong" | "signalMedium" | "signalWeak" | null {
  if (rssi == null) return null;
  if (rssi > -60) return "signalStrong";
  if (rssi > -75) return "signalMedium";
  return "signalWeak";
}

interface NearbyDeviceRowProps {
  device: Device;
  isConnecting: boolean;
  onConnect: (device: Device) => void;
  isLast: boolean;
}

export function NearbyDeviceRow({ device, isConnecting, onConnect, isLast }: NearbyDeviceRowProps) {
  const colors = useThemeColors();
  const { t } = useTranslation("connection");

  const sigKey = signalKey(device.rssi);

  const presentation = presentMobileDevice(device);
  const title = mobileDevicePrimaryLabel(presentation, t("identity.unknownDevice"));
  // Omit the "Measurement device" role label here: before the identity
  // handshake completes the role is only assumed, and dropping it keeps the
  // device's identifier (often a full MAC) fully visible instead of truncated.
  const subParts = mobileDeviceSecondaryParts(presentation, {
    identifier: (id) => t("identity.identifier", { id }),
  });
  if (sigKey) subParts.push(t("deviceList.signal", { strength: t(`deviceList.${sigKey}`) }));
  const subtitle = subParts.join("  ·  ");

  return (
    <View className={isLast ? "py-3" : "border-border border-b py-3"}>
      <DeviceRow
        icon={<View className="w-6 items-center">{pickIcon(device, 22, colors.primary)}</View>}
        title={title}
        subtitle={subtitle}
        action={
          isConnecting ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <Button
              title={t("deviceSheet.connect")}
              variant="secondary"
              size="sm"
              onPress={() => onConnect(device)}
            />
          )
        }
      />
    </View>
  );
}
