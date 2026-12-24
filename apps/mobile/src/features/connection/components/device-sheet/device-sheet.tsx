import { BottomSheetModal, BottomSheetView } from "@gorhom/bottom-sheet";
import { useQuery } from "@tanstack/react-query";
import { Bluetooth, ChevronDown, Usb, X } from "lucide-react-native";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { ScrollView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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
import { themeFonts } from "~/shared/theme/tokens.generated";
import { Button } from "~/shared/ui/Button";
import { useBottomSheetController } from "~/shared/ui/hooks/use-bottom-sheet-controller";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { ConnectedDeviceRow } from "./connected-device-row";
import { IconSync } from "./icon-sync";
import { NearbyDeviceRow } from "./nearby-device-row";

export function DeviceSheet() {
  const isOpen = useDeviceSheetStore((s) => s.isOpen);
  const close = useDeviceSheetStore((s) => s.close);
  const insets = useSafeAreaInsets();
  const themeColors = useThemeColors();
  const { t } = useTranslation("connection");
  const { sheetRef, renderBackdrop } = useBottomSheetController({ visible: isOpen });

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
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      backdropComponent={renderBackdrop}
      onDismiss={close}
      handleIndicatorStyle={{ backgroundColor: themeColors.mutedForeground }}
      backgroundStyle={{ backgroundColor: themeColors.card }}
      stackBehavior="push"
    >
      <BottomSheetView className="bg-card gap-3 px-4" style={{ paddingBottom: insets.bottom + 16 }}>
        <View className="flex-row items-center justify-between">
          <Text className="text-foreground" style={{ fontFamily: themeFonts.bold, fontSize: 20 }}>
            {t("deviceSheet.title")}
          </Text>
          <Pressable onPress={close} hitSlop={8} className="p-1">
            <X size={22} color={themeColors.foreground} />
          </Pressable>
        </View>

        {/* Connected devices */}
        {hasConnected ? (
          <View className="gap-2">
            {connectedDevices.length > 1 ? (
              <Text
                className="text-foreground"
                style={{ fontFamily: themeFonts.bold, fontSize: 14 }}
              >
                {t("deviceSheet.connectedCount", { count: connectedDevices.length })}
              </Text>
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
          <View className="bg-card border-border rounded-xl border p-3.5">
            <View className="flex-row items-center gap-3">
              <View
                className="h-12 w-12 items-center justify-center"
                style={{ borderRadius: 14, backgroundColor: themeColors.muted }}
              >
                <CurrentDeviceIcon size={22} color={themeColors.mutedForeground} />
              </View>
              <View className="min-w-0 flex-1">
                {lastConnectedDevice ? (
                  <>
                    <Text
                      className="text-foreground"
                      style={{ fontFamily: themeFonts.bold, fontSize: 15 }}
                      numberOfLines={1}
                    >
                      {t("deviceSheet.reconnectTitle", { name: reconnectName })}
                    </Text>
                    <Text className="text-muted-foreground mt-0.5 text-[12px]" numberOfLines={1}>
                      {t("deviceSheet.reconnectSub", { mac: lastConnectedDevice.id })}
                    </Text>
                  </>
                ) : (
                  <>
                    <Text
                      className="text-foreground"
                      style={{ fontFamily: themeFonts.bold, fontSize: 15 }}
                      numberOfLines={1}
                    >
                      {t("deviceSheet.noDeviceTitle")}
                    </Text>
                    <Text className="text-muted-foreground mt-0.5 text-[12px]" numberOfLines={2}>
                      {t("deviceSheet.noDeviceSub")}
                    </Text>
                  </>
                )}
              </View>
              {lastConnectedDevice ? (
                <Button
                  title={t("deviceSheet.reconnect")}
                  variant="primary"
                  size="sm"
                  onPress={() => void handleConnect(lastConnectedDevice)}
                  isLoading={connectingDeviceId === lastConnectedDevice.id}
                />
              ) : null}
            </View>
          </View>
        )}

        {/* Nearby devices section */}
        <View className="mt-2 flex-row items-center justify-between">
          <Text className="text-foreground" style={{ fontFamily: themeFonts.bold, fontSize: 14 }}>
            {t("deviceSheet.nearbyTitle")}
          </Text>
          <Pressable
            onPress={() => refreshDevices()}
            disabled={isFetching}
            hitSlop={8}
            className="flex-row items-center gap-1.5"
          >
            <IconSync size={14} color={themeColors.secondaryForeground} spinning={isFetching} />
            <Text className="text-primary text-[13px] font-bold">
              {isFetching ? t("deviceSheet.scanning") : t("deviceSheet.scan")}
            </Text>
          </Pressable>
        </View>

        {bluetoothPermissionGranted === false ? (
          <View className="border-border bg-card flex-row items-center gap-3 rounded-xl border p-3.5">
            <View
              className="h-10 w-10 items-center justify-center"
              style={{ borderRadius: 12, backgroundColor: themeColors.muted }}
            >
              <Bluetooth size={20} color={themeColors.mutedForeground} />
            </View>
            <View className="min-w-0 flex-1">
              <Text
                className="text-foreground"
                style={{ fontFamily: themeFonts.bold, fontSize: 14 }}
              >
                {t("deviceSheet.permissionHeading")}
              </Text>
              <Text className="text-muted-foreground mt-0.5 text-[12px]" numberOfLines={2}>
                {t("deviceSheet.permissionExplainer")}
              </Text>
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

        <View className="border-border bg-card rounded-xl border px-3.5">
          {nearbyDevices.length === 0 ? (
            <Text className="text-muted-foreground py-3 text-[13px]">{t("deviceList.empty")}</Text>
          ) : (
            <ScrollView style={{ maxHeight: 280 }}>
              {visibleDevices.map((d, i) => (
                <NearbyDeviceRow
                  key={d.id}
                  device={d}
                  isConnecting={connectingDeviceId === d.id}
                  onConnect={(dev) => void handleConnect(dev)}
                  isLast={i === visibleDevices.length - 1 && !collapseUnnamed}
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
            </ScrollView>
          )}
        </View>

        <Text className="text-muted-foreground mt-1 text-center text-[12px]">
          {t("deviceSheet.helperText")}
        </Text>
      </BottomSheetView>
    </BottomSheetModal>
  );
}
