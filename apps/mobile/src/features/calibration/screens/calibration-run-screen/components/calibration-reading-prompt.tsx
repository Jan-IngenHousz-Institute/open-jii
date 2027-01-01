import React from "react";
import { View } from "react-native";
import type { OperatorRequest } from "~/features/calibration/hooks/use-calibration-operator";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Card } from "~/shared/ui/Card";
import { Text } from "~/shared/ui/text";

import type { SeriesCell } from "@repo/iot";

interface CalibrationReadingPromptProps {
  request: Extract<OperatorRequest, { kind: "confirmReading" }>;
}

function cellText(cell: SeriesCell | null): string {
  if (cell === null) return "";
  return typeof cell === "object" ? JSON.stringify(cell) : String(cell);
}

/** A point the operator just produced, offered back before it is kept. */
export function CalibrationReadingPrompt({ request }: CalibrationReadingPromptProps) {
  const { t } = useTranslation("calibration");
  const { reading } = request;
  const stimulus = reading.stimulus;
  const title =
    stimulus === undefined
      ? t("prompt.confirmReading")
      : t("prompt.confirmReadingAt", { stimulus: cellText(stimulus) });

  function keep() {
    request.resolve(true);
  }

  function retake() {
    request.resolve(false);
  }

  function renderColumn([column, cell]: [string, SeriesCell | null]) {
    return (
      <View key={column} className="flex-row justify-between gap-3">
        <Text className="text-muted-foreground text-[13px]">{column}</Text>
        <Text className="text-foreground shrink text-[13px]" numberOfLines={2}>
          {cellText(cell)}
        </Text>
      </View>
    );
  }

  return (
    <Card className="gap-3">
      <Text className="text-foreground text-[15px] font-bold">{title}</Text>
      <View className="gap-1">{Object.entries(reading.row).map(renderColumn)}</View>
      <View className="gap-2">
        <Button title={t("prompt.keepReading")} variant="primary" onPress={keep} />
        <Button title={t("prompt.retakeReading")} variant="ghost" onPress={retake} />
      </View>
    </Card>
  );
}
