import React from "react";
import { Text, View } from "react-native";
import { coefficientText } from "~/features/calibration/domain/coefficient-text";
import { useTranslation } from "~/shared/i18n";
import { Card } from "~/shared/ui/Card";
import { Tag } from "~/shared/ui/Tag";

import type { CalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

interface CalibrationBlockCardProps {
  name: string;
  block: CalibrationBlock;
  /** The coefficients in force on the sensor now, or undefined when nothing is. */
  inForce: Record<string, number | number[]> | undefined;
}

/** One block of the fit: its verdict first, then each coefficient beside the one in force. */
export function CalibrationBlockCard({ name, block, inForce }: CalibrationBlockCardProps) {
  const { t } = useTranslation("calibration");
  const isSkipped = block.status === "skipped";
  const isPassed = block.status === "computed" && block.quality?.passed !== false;
  const reasons = Array.isArray(block.quality?.reasons) ? block.quality.reasons.map(String) : [];
  const verdict = isSkipped ? t("review.skipped") : t(isPassed ? "review.passed" : "review.failed");

  function renderCoefficient([coefficient, value]: [string, number | number[]]) {
    const previous = inForce?.[coefficient];
    return (
      <View key={coefficient} className="flex-row items-baseline justify-between gap-3">
        <Text className="text-on-surface text-[14px]">{coefficient}</Text>
        <View className="shrink items-end">
          <Text className="text-on-surface font-mono text-[14px]">{coefficientText(value)}</Text>
          <Text className="text-muted-body text-[11px]">
            {previous === undefined
              ? t("review.nothingInForce")
              : t("review.inForce", { value: coefficientText(previous) })}
          </Text>
        </View>
      </View>
    );
  }

  function renderReason(reason: string) {
    return (
      <Text key={reason} className="text-muted-body text-[12px]">
        {reason}
      </Text>
    );
  }

  return (
    <Card className="gap-2">
      <View className="flex-row items-center justify-between">
        <Text className="text-on-surface text-[15px] font-bold">{name}</Text>
        <Tag variant={isPassed ? "synced" : isSkipped ? "default" : "failed"}>{verdict}</Tag>
      </View>
      {Object.entries(block.coefficients ?? {}).map(renderCoefficient)}
      {block.reason === undefined ? null : renderReason(block.reason)}
      {reasons.map(renderReason)}
    </Card>
  );
}
