import { Bluetooth, Cloud, Download } from "lucide-react-native";
import React from "react";
import { View } from "react-native";
import { useConnectedDevice } from "~/features/connection/hooks/use-device-connection";
import {
  mobileDevicePrimaryLabel,
  presentMobileDevice,
} from "~/features/connection/services/mobile-device-presentation";
import { useDeviceSheetStore } from "~/features/connection/stores/use-device-sheet-store";
import { useScannerCommandExecutorStore } from "~/features/connection/stores/use-scanner-command-executor-store";
import {
  useAllMeasurements,
  useMeasurementCounts,
} from "~/features/recent-measurements/hooks/use-all-measurements";
import { useExportMeasurements } from "~/features/recent-measurements/hooks/use-export-measurements";
import { useTranslation } from "~/shared/i18n";
import { formatTimeAgo } from "~/shared/time/format-time-ago";
import { RowItem } from "~/shared/ui/RowItem";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { SectionHeading } from "~/shared/ui/section-heading";

export function ProfileHardwareCard() {
  const colors = useThemeColors();
  const { t } = useTranslation(["profile", "recentMeasurements"]);
  const { t: tConnection } = useTranslation("connection");
  const { data: connectedDevice } = useConnectedDevice();
  const identity = useScannerCommandExecutorStore((s) =>
    connectedDevice ? s.executors.get(connectedDevice.id)?.identity : undefined,
  );
  const { counts, unsyncedCount: queued, isError: isCountError } = useMeasurementCounts();
  const { measurements: allMeasurements, isError: isListError } = useAllMeasurements("synced");
  const { exportMeasurements } = useExportMeasurements();

  const lastSynced = allMeasurements[0]?.timestamp;
  const lastSyncLabel = lastSynced ? formatTimeAgo(lastSynced, t) : "—";
  const dataSyncSub = () => {
    if (isCountError || isListError) return t("recentMeasurements:readError.title");
    if (!counts) return undefined;
    if (!lastSynced) return t("hardware.dataSyncSubNever");
    return queued > 0
      ? t("hardware.dataSyncSubQueued", { count: queued, lastSync: lastSyncLabel })
      : t("hardware.dataSyncSubAllSynced", { lastSync: lastSyncLabel });
  };
  const connectedDeviceName = connectedDevice
    ? mobileDevicePrimaryLabel(
        presentMobileDevice(connectedDevice, identity),
        tConnection("identity.unknownDevice"),
      )
    : undefined;

  return (
    <View className="mb-8">
      <SectionHeading title={t("hardware.section")} />
      <RowItem
        icon={<Bluetooth size={22} color={colors.primary} />}
        title={t("hardware.devices")}
        subtitle={
          connectedDevice
            ? t("hardware.devicesSubConnected", { name: connectedDeviceName })
            : t("hardware.devicesSubDisconnected")
        }
        onPress={() => useDeviceSheetStore.getState().open()}
      />
      <RowItem
        icon={<Cloud size={22} color={colors.primary} />}
        title={t("hardware.dataSync")}
        subtitle={dataSyncSub()}
        onPress={exportMeasurements}
        right={<Download size={22} color={colors.primary} />}
        isLast
      />
    </View>
  );
}
