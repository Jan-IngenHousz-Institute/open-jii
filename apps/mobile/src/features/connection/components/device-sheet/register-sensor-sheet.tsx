import { BottomSheetModal, BottomSheetView } from "@gorhom/bottom-sheet";
import React from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { SensorKey } from "~/features/connection/domain/sensor-registration";
import { useTranslation } from "~/shared/i18n";
import { themeFonts } from "~/shared/theme/tokens.generated";
import { useBottomSheetController } from "~/shared/ui/hooks/use-bottom-sheet-controller";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

import { RegisterSensorForm } from "./register-sensor-form";

interface RegisterSensorSheetProps {
  /** The sensor being registered; null keeps the sheet closed. */
  sensorKey: SensorKey | null;
  title: string;
  reportedName: string;
  onClose: () => void;
}

export function RegisterSensorSheet({
  sensorKey,
  title,
  reportedName,
  onClose,
}: RegisterSensorSheetProps) {
  const { t } = useTranslation("connection");
  const themeColors = useThemeColors();
  const insets = useSafeAreaInsets();
  const { sheetRef, renderBackdrop } = useBottomSheetController({ visible: sensorKey !== null });

  return (
    <BottomSheetModal
      ref={sheetRef}
      enableDynamicSizing
      backdropComponent={renderBackdrop}
      onDismiss={onClose}
      handleIndicatorStyle={{ backgroundColor: themeColors.mutedForeground }}
      backgroundStyle={{ backgroundColor: themeColors.card }}
      stackBehavior="push"
      keyboardBehavior="interactive"
      android_keyboardInputMode="adjustResize"
    >
      <BottomSheetView className="bg-card px-4" style={{ paddingBottom: insets.bottom + 16 }}>
        <Text className="text-foreground" style={{ fontFamily: themeFonts.bold, fontSize: 17 }}>
          {t("registerSensor.title", { name: title })}
        </Text>
        <Text className="text-muted-foreground mt-1 text-[12.5px]">{t("registerSensor.hint")}</Text>
        {sensorKey !== null ? (
          <RegisterSensorForm sensorKey={sensorKey} reportedName={reportedName} onDone={onClose} />
        ) : null}
      </BottomSheetView>
    </BottomSheetModal>
  );
}
