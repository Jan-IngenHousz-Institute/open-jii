import { BottomSheetModal, BottomSheetScrollView } from "@gorhom/bottom-sheet";
import React from "react";
import { Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "~/shared/i18n";
import { useBottomSheetController } from "~/shared/ui/hooks/use-bottom-sheet-controller";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

import { CalibrationChoiceRow } from "./calibration-choice-row";

interface ChooseSensorSheetProps {
  isOpen: boolean;
  title: string;
  /** The serial the connected sensor reports, which none of the candidates can be held against. */
  reportedSerial: string;
  candidates: IotDevice[];
  onChoose: (device: IotDevice) => void;
  onClose: () => void;
}

export function ChooseSensorSheet({
  isOpen,
  title,
  reportedSerial,
  candidates,
  onChoose,
  onClose,
}: ChooseSensorSheetProps) {
  const { t } = useTranslation("connection");
  const themeColors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { sheetRef, renderBackdrop } = useBottomSheetController({ visible: isOpen });

  function renderCandidate(candidate: IotDevice) {
    return (
      <CalibrationChoiceRow
        key={candidate.id}
        name={candidate.name ?? candidate.serialNumber}
        detail={t("registerSensor.candidateSerial", { serial: candidate.serialNumber })}
        onPress={() => onChoose(candidate)}
      />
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
      <BottomSheetScrollView
        className="bg-card"
        contentContainerStyle={{
          gap: 8,
          paddingHorizontal: 16,
          paddingBottom: insets.bottom + 16,
        }}
      >
        <Text className="text-on-surface" style={{ fontFamily: "Poppins-Bold", fontSize: 17 }}>
          {t("registerSensor.chooseTitle", { name: title })}
        </Text>
        <Text className="text-muted-body mb-1 text-[12.5px]">
          {t("registerSensor.chooseHint", { serial: reportedSerial })}
        </Text>
        {candidates.map(renderCandidate)}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}
