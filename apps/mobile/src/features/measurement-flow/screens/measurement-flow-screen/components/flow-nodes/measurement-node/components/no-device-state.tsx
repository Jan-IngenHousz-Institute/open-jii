import React, { useEffect, useRef } from "react";
import { View } from "react-native";
import { useDeviceSheetStore } from "~/features/connection/stores/use-device-sheet-store";
import { BackButton } from "~/features/measurement-flow/screens/measurement-flow-screen/components/back-button";
import {
  StepPage,
  StepTitle,
} from "~/features/measurement-flow/screens/measurement-flow-screen/components/step-page";
import { useBackStep } from "~/features/measurement-flow/screens/measurement-flow-screen/hooks/use-back-step";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";

export function NoDeviceState() {
  const { t } = useTranslation("measurementFlow");
  const openDeviceSheet = useDeviceSheetStore((s) => s.open);
  const goBack = useBackStep();

  // Auto-open the connect overlay once when this state first appears. The ref
  // guard keeps the 3s connected-device poll re-renders from re-opening it; a
  // fresh disconnect remounts the component (new ref), so it opens again then.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    openDeviceSheet();
  }, [openDeviceSheet]);

  return (
    <StepPage
      footer={
        <View className="flex-row items-center">
          <BackButton onPress={goBack} />
          <Button
            title={t("measurementFlow:measurementNode.connectToDevice")}
            onPress={openDeviceSheet}
            size="lg"
            className="flex-1"
          />
        </View>
      }
    >
      <StepTitle>{t("measurementFlow:measurementNode.noDevice.connectFirst")}</StepTitle>
    </StepPage>
  );
}
