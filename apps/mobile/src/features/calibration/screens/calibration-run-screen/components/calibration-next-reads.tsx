import React from "react";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

import type { PromptNext } from "@repo/iot";

interface CalibrationNextReadsProps {
  next: PromptNext | undefined;
}

/** What answering sets off by itself, so the operator sets up before the sensor is read. */
export function CalibrationNextReads({ next }: CalibrationNextReadsProps) {
  const { t } = useTranslation("calibration");
  const reads = next?.reads ?? [];

  if (reads.length === 0) {
    return null;
  }

  return (
    <Text className="text-muted-foreground text-[12px]">
      {t("prompt.readsNext", { columns: reads.join(", ") })}
    </Text>
  );
}
