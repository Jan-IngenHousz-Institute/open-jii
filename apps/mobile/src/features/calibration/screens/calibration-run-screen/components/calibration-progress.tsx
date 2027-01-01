import React from "react";
import { useTranslation } from "~/shared/i18n";
import { Text } from "~/shared/ui/text";

import type { ProcedureProgress } from "@repo/iot";

interface CalibrationProgressProps {
  events: readonly ProcedureProgress[];
}

/** Where the procedure is, as the interpreter reports it. */
export function CalibrationProgress({ events }: CalibrationProgressProps) {
  const { t } = useTranslation("calibration");
  const step = [...events].reverse().find((event) => event.kind === "step");

  if (step?.kind !== "step") {
    return <Text className="text-muted-foreground text-[13px]">{t("run.reading")}</Text>;
  }

  return (
    <Text className="text-muted-foreground text-[13px]">
      {t("run.step", { index: step.index + 1, total: step.total })}
    </Text>
  );
}
