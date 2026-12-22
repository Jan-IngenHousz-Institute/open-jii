import { BottomSheetModal, BottomSheetView } from "@gorhom/bottom-sheet";
import { useRouter } from "expo-router";
import React from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type {
  OfferedCalibration,
  RefusedCalibration,
} from "~/features/calibration/domain/calibration-offer";
import { calibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import { useCalibrationOffer } from "~/features/calibration/hooks/use-calibration-offer";
import { useRefusalSentence } from "~/features/calibration/hooks/use-refusal-sentence";
import type { RegisterableSensor } from "~/features/connection/domain/sensor-registration";
import { useDeviceSheetStore } from "~/features/connection/stores/use-device-sheet-store";
import { useTranslation } from "~/shared/i18n";
import type { Device } from "~/shared/types/device";
import { useBottomSheetController } from "~/shared/ui/hooks/use-bottom-sheet-controller";
import { useIsOnline } from "~/shared/ui/hooks/use-is-online";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

import { zReportedFirmwareVersion } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { IotDevice } from "@repo/api/domains/iot/iot.schema";
import type { DeviceIdentity } from "@repo/iot";

import { CalibrationChoiceRow } from "./calibration-choice-row";

/** The connected sensor a calibration is picked for, and the device it is registered as. */
export interface CalibrationTarget {
  device: Device;
  sensor: IotDevice;
  family: RegisterableSensor;
  identity: DeviceIdentity | undefined;
}

interface CalibrateSensorSheetProps {
  /** The sensor being calibrated; null keeps the sheet closed. */
  target: CalibrationTarget | null;
  title: string;
  onClose: () => void;
}

export function CalibrateSensorSheet({ target, title, onClose }: CalibrateSensorSheetProps) {
  const { t } = useTranslation("calibration");
  const themeColors = useThemeColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const closeDeviceSheet = useDeviceSheetStore((s) => s.close);
  const refusalSentence = useRefusalSentence();
  const { data: online } = useIsOnline();
  const { sheetRef, renderBackdrop } = useBottomSheetController({ visible: target !== null });

  // A version the contract would refuse is left out, and the route then answers the latest release.
  const firmware = zReportedFirmwareVersion.safeParse(target?.identity?.firmwareVersion);
  const { offer, error } = useCalibrationOffer(
    target?.family ?? "minipar",
    firmware.success ? firmware.data : undefined,
    target !== null && online === true,
  );
  const isOffline = online === false;
  // Every account may list calibrations, so a refusal here is calibration not switched on for it.
  const isSwitchedOff = error !== null && calibrationRefusal(error).kind === "forbidden";
  const hasBenchOnly = offer.benchOnly.length > 0;
  const hasNone = offer.offered.length === 0 && offer.refused.length === 0 && !hasBenchOnly;

  function leaveFor(path: Parameters<typeof router.push>[0]) {
    onClose();
    closeDeviceSheet();
    router.push(path);
  }

  function pick({ definition }: OfferedCalibration) {
    if (target === null) return;
    leaveFor({
      pathname: "/calibration/run",
      params: {
        connectionId: target.device.id,
        deviceId: target.sensor.id,
        definitionId: definition.id,
      },
    });
  }

  function openHistory() {
    if (target === null) return;
    leaveFor({
      pathname: "/calibration/history/[deviceId]",
      params: { deviceId: target.sensor.id },
    });
  }

  function renderOffered(choice: OfferedCalibration) {
    return (
      <CalibrationChoiceRow
        key={choice.definition.id}
        name={choice.definition.name}
        detail={t("sheet.version", { version: choice.version.version })}
        onPress={() => pick(choice)}
      />
    );
  }

  function renderRefused({ definition, error: refusal }: RefusedCalibration) {
    return (
      <CalibrationChoiceRow
        key={definition.id}
        name={definition.name}
        detail={refusalSentence(calibrationRefusal(refusal))}
      />
    );
  }

  function renderBody() {
    if (isOffline) {
      return <Text className="text-muted-body text-[13px]">{t("action.offline")}</Text>;
    }
    if (error !== null) {
      return (
        <Text className="text-error text-[13px]">
          {t(isSwitchedOff ? "sheet.switchedOff" : "sheet.loadFailed")}
        </Text>
      );
    }
    if (!offer.isSettled) {
      return (
        <ActivityIndicator color={themeColors.brand} accessibilityLabel={t("sheet.loading")} />
      );
    }
    if (hasNone) {
      return <Text className="text-muted-body text-[13px]">{t("sheet.none")}</Text>;
    }
    return (
      <View className="gap-2">
        {offer.offered.map(renderOffered)}
        {offer.refused.length > 0 ? (
          <Text className="text-on-surface mt-2 text-[13px] font-bold">
            {t("sheet.refusedHeading")}
          </Text>
        ) : null}
        {offer.refused.map(renderRefused)}
        {hasBenchOnly ? (
          <Text className="text-muted-body mt-1 text-[12px]">{t("sheet.benchOnly")}</Text>
        ) : null}
      </View>
    );
  }

  return (
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      backdropComponent={renderBackdrop}
      onDismiss={onClose}
      handleIndicatorStyle={{ backgroundColor: themeColors.inactive }}
      backgroundStyle={{ backgroundColor: themeColors.card }}
      stackBehavior="push"
    >
      <BottomSheetView className="bg-card gap-3 px-4" style={{ paddingBottom: insets.bottom + 16 }}>
        <Text className="text-on-surface" style={{ fontFamily: "Poppins-Bold", fontSize: 17 }}>
          {t("sheet.title", { name: title })}
        </Text>
        <Text className="text-muted-body text-[12.5px]">{t("sheet.hint")}</Text>
        {renderBody()}
        <Pressable onPress={openHistory} hitSlop={8} className="self-start py-1">
          <Text className="text-primary text-[13px] font-bold">{t("sheet.history")}</Text>
        </Pressable>
      </BottomSheetView>
    </BottomSheetModal>
  );
}
