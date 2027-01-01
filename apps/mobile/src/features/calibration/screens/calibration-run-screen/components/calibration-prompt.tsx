import React from "react";
import type { OperatorRequest } from "~/features/calibration/hooks/use-calibration-operator";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

import { CalibrationAcknowledgePrompt } from "./calibration-acknowledge-prompt";
import { CalibrationReadingPrompt } from "./calibration-reading-prompt";
import { CalibrationValuePrompt } from "./calibration-value-prompt";

interface CalibrationPromptProps {
  /** What the procedure waits on the operator for; null while it reads the sensor by itself. */
  request: OperatorRequest | null;
}

export function CalibrationPrompt({ request }: CalibrationPromptProps) {
  const { t } = useTranslation("calibration");

  if (request === null) {
    return <Text className="text-muted-foreground text-[13px]">{t("run.reading")}</Text>;
  }

  switch (request.kind) {
    case "acknowledge":
      return <CalibrationAcknowledgePrompt key={request.prompt} request={request} />;
    case "readValue":
      return <CalibrationValuePrompt key={request.prompt} request={request} />;
    case "confirmReading":
      return <CalibrationReadingPrompt request={request} />;
  }
}
