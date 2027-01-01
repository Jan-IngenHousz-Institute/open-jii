import React from "react";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

import { StepPage } from "../step-page";

export function EmptyState() {
  const { t } = useTranslation("measurementFlow");

  return (
    <StepPage>
      <Text className="text-foreground text-[18px] font-medium">
        {t("measurementFlow:flowStates.empty")}
      </Text>
    </StepPage>
  );
}
