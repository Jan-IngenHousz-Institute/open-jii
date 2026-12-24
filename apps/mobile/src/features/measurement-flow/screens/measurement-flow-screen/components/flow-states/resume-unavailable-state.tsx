import React from "react";
import { useExitFlowSheetStore } from "~/features/measurement-flow/stores/use-exit-flow-sheet-store";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

import { StepPage, StepTitle } from "../step-page";

// Exit opens the existing exit sheet (Pause / Discard).
export function ResumeUnavailableState() {
  const { t } = useTranslation("measurementFlow");

  return (
    <StepPage
      footer={
        <Button
          title={t("measurementFlow:flowStates.resumeUnavailable.exit")}
          onPress={() => useExitFlowSheetStore.getState().open()}
          size="lg"
        />
      }
    >
      <StepTitle>{t("measurementFlow:flowStates.resumeUnavailable.title")}</StepTitle>
      <Text className="text-muted-foreground pt-3 text-[18px] leading-[26px]">
        {t("measurementFlow:flowStates.resumeUnavailable.body")}
      </Text>
    </StepPage>
  );
}
