import { useQuery } from "@tanstack/react-query";
import { Bluetooth, ChevronDown, Usb } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { useBatteryLevel } from "~/features/connection/hooks/use-battery-level";
import {
  useAllDevices,
  useConnectedDevices,
} from "~/features/connection/hooks/use-device-connection";
import { useDeviceConnectionStore } from "~/features/connection/hooks/use-device-connection-store";
import { useDeviceSheetActions } from "~/features/connection/hooks/use-device-sheet-actions";
import { partitionDevices } from "~/features/connection/services/device-connection-manager/device-sort";
import {
  mobileDevicePrimaryLabel,
  presentMobileDevice,
} from "~/features/connection/services/mobile-device-presentation";
import {
  hasBluetoothPermission,
  requestBluetoothPermission,
} from "~/features/connection/services/request-bluetooth-permissions";
import { useDeviceSheetStore } from "~/features/connection/stores/use-device-sheet-store";
import { useScannerCommandExecutorStore } from "~/features/connection/stores/use-scanner-command-executor-store";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { SectionHeading } from "~/shared/ui/section-heading";
import { Sheet } from "~/shared/ui/sheet";
import { Text } from "~/shared/ui/text";

import { ConnectedDeviceRow } from "./connected-device-row";
import { DeviceRow } from "./device-row";
import { IconSync } from "./icon-sync";
import { NearbyDeviceRow } from "./nearby-device-row";

export function DeviceSheet() {
  const isOpen = useDeviceSheetStore((s) => s.isOpen);
  const close = useDeviceSheetStore((s) => s.close);
  const themeColors = useThemeColors();
  const { t } = useTranslation("connection");

  const { data: connectedDevices = [] } = useConnectedDevices();
  const executors = useScannerCommandExecutorStore((s) => s.executors);
  const lastConnectedDevice = useDeviceConnectionStore((s) => s.lastConnectedDevice);
  const batteryLevel = useBatteryLevel();
  const { data: nearbyDevices = [], refetch: refreshDevices, isFetching } = useAllDevices();
  const { handleConnect, handleDisconnect, connectingDeviceId } = useDeviceSheetActions();

  const [showAllDevices, setShowAllDevices] = useState(false);
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  if (prevIsOpen !== isOpen) {
    setPrevIsOpen(isOpen);
    if (!isOpen) setShowAllDevices(false);
  }
  const { data: bluetoothPermissionGranted, refetch: refreshBluetoothPermission } = useQuery({
    queryKey: ["bluetooth-permission"],
    queryFn: hasBluetoothPermission,
    enabled: isOpen,
    networkMode: "always",
  });
  // Already-connected devices are shown in the connected list above, not as
  // pairable nearby rows.
  const availableDevices = useMemo(() => {
    const connectedIds = new Set(connectedDevices.map((d) => d.id));
    return nearbyDevices.filter((d) => !connectedIds.has(d.id));
  }, [nearbyDevices, connectedDevices]);
  const { named, unnamed } = useMemo(() => partitionDevices(availableDevices), [availableDevices]);
  // When nothing has a friendly name (common for Bluetooth discovery),
  // show every device directly instead of an empty list above "See more".
  const collapseUnnamed = named.length > 0 && !showAllDevices;
  const visibleDevices = collapseUnnamed ? named : [...named, ...unnamed];

  const handleAllowBluetooth = useCallback(async () => {
    const granted = await requestBluetoothPermission();
    if (granted) {
      // Discovery is kicked off by the open+permission effect below once the
      // permission query reflects the grant.
      void refreshBluetoothPermission();
    }
  }, [refreshBluetoothPermission]);

  // Stream devices once the permission check has answered; refreshDevices
  // skips Bluetooth without it, and reruns with it after a grant.
  useEffect(() => {
    if (isOpen && bluetoothPermissionGranted !== undefined) void refreshDevices();
  }, [isOpen, bluetoothPermissionGranted, refreshDevices]);

  const hasConnected = connectedDevices.length > 0;
  // USB devices accumulate through a hub; hint that more can be added.
  const primaryIsWired = hasConnected && connectedDevices[0].type !== "bluetooth-classic";
  // Reflect the connection type on the reconnect card (cable vs over-the-air).
  const CurrentDeviceIcon = lastConnectedDevice?.type === "usb" ? Usb : Bluetooth;
  const reconnectPresentation = lastConnectedDevice
    ? presentMobileDevice(lastConnectedDevice)
    : undefined;
  const reconnectName = reconnectPresentation
    ? mobileDevicePrimaryLabel(reconnectPresentation, t("identity.unknownDevice"))
    : undefined;

  return (
    <Sheet visible={isOpen} onClose={close} title={t("deviceSheet.title")}>
      {/* Connected devices */}
      {hasConnected ? (
        <View className="gap-2">
          {connectedDevices.length > 1 ? (
            <SectionHeading
              title={t("deviceSheet.connectedCount", { count: connectedDevices.length })}
            />
          ) : null}
          {connectedDevices.map((d, i) => (
            <ConnectedDeviceRow
              key={d.id}
              device={d}
              identity={executors.get(d.id)?.identity}
              batteryLevel={i === 0 ? (batteryLevel ?? undefined) : undefined}
              onDisconnect={(dev) => void handleDisconnect(dev)}
            />
          ))}
          {primaryIsWired ? (
            <Text className="text-muted-foreground text-[12px]">
              {t("deviceSheet.addAnotherHint")}
            </Text>
          ) : null}
        </View>
      ) : (
        <View className="py-2">
          <DeviceRow
            icon={
              <View className="w-6 items-center">
                <CurrentDeviceIcon size={22} color={themeColors.mutedForeground} />
              </View>
            }
            title={
              lastConnectedDevice
                ? t("deviceSheet.reconnectTitle", { name: reconnectName })
                : t("deviceSheet.noDeviceTitle")
            }
            subtitle={
              lastConnectedDevice
                ? t("deviceSheet.reconnectSub", { mac: lastConnectedDevice.id })
                : t("deviceSheet.noDeviceSub")
            }
            action={
              lastConnectedDevice ? (
                <Button
                  title={t("deviceSheet.reconnect")}
                  variant="primary"
                  size="sm"
                  onPress={() => void handleConnect(lastConnectedDevice)}
                  isLoading={connectingDeviceId === lastConnectedDevice.id}
                />
              ) : null
            }
          />
        </View>
      )}

      {/* Nearby devices section */}
      <View className="mt-2 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <SectionHeading title={t("deviceSheet.nearbyTitle")} />
        <Pressable
          onPress={() => refreshDevices()}
          disabled={isFetching}
          hitSlop={8}
          className="flex-row items-center gap-1.5"
        >
          <IconSync size={14} color={themeColors.primary} spinning={isFetching} />
          <Text className="text-primary text-[13px] font-semibold">
            {isFetching ? t("deviceSheet.scanning") : t("deviceSheet.scan")}
          </Text>
        </Pressable>
      </View>

      {bluetoothPermissionGranted === false ? (
        <View className="gap-3 py-2">
          <View className="flex-row items-center gap-3">
            <View className="w-6 items-center">
              <Bluetooth size={20} color={themeColors.mutedForeground} />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-foreground text-[14px] font-semibold">
                {t("deviceSheet.permissionHeading")}
              </Text>
              <Text className="text-muted-foreground mt-0.5 text-[12px]">
                {t("deviceSheet.permissionExplainer")}
              </Text>
            </View>
          </View>
          <Button
            title={t("deviceSheet.allowBluetooth")}
            variant="primary"
            size="sm"
            hitSlop={8}
            accessibilityLabel={t("deviceSheet.allowBluetooth")}
            onPress={() => void handleAllowBluetooth()}
          />
        </View>
      ) : null}

      {nearbyDevices.length === 0 || visibleDevices.length > 0 ? (
        <View>
          {nearbyDevices.length === 0 ? (
            <Text className="text-muted-foreground py-3 text-[13px]">{t("deviceList.empty")}</Text>
          ) : (
            <>
              {visibleDevices.map((d, i) => (
                <NearbyDeviceRow
                  key={d.id}
                  device={d}
                  isConnecting={connectingDeviceId === d.id}
                  onConnect={(dev) => void handleConnect(dev)}
                  isLast={i === visibleDevices.length - 1}
                />
              ))}
              {collapseUnnamed && unnamed.length > 0 ? (
                <Pressable
                  onPress={() => setShowAllDevices(true)}
                  className="flex-row items-center justify-center gap-1.5 py-3"
                >
                  <ChevronDown size={16} color={themeColors.mutedForeground} />
                  <Text className="text-muted-foreground text-[13px] font-semibold">
                    {t("deviceSheet.seeMoreDevices", { count: unnamed.length })}
                  </Text>
                </Pressable>
              ) : null}
            </>
          )}
        </View>
      ) : null}

      <Text className="text-muted-foreground mt-1 text-[13px]">{t("deviceSheet.helperText")}</Text>
    </Sheet>
  );
}
