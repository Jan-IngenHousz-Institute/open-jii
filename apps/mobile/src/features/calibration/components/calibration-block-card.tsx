import React from "react";
import { View } from "react-native";
import { blockReasons } from "~/features/calibration/domain/block-reasons";
import type { BlockReason } from "~/features/calibration/domain/block-reasons";
import { coefficientText } from "~/features/calibration/domain/coefficient-text";
import { useCheckSentence } from "~/features/calibration/hooks/use-check-sentence";
import { useTranslation } from "~/shared/i18n";
import { Card } from "~/shared/ui/Card";
import { Tag } from "~/shared/ui/Tag";
import { Text } from "~/shared/ui/text";

import type { CalibrationBlock } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

interface CalibrationBlockCardProps {
  name: string;
  block: CalibrationBlock;
  /** The coefficients in force on the sensor now, null when nothing is, absent when not known. */
  inForce?: Record<string, number | number[]> | null;
}

/** One block of the fit: its verdict first, then each coefficient, beside the one in force if known. */
export function CalibrationBlockCard({ name, block, inForce }: CalibrationBlockCardProps) {
  const { t } = useTranslation("calibration");
  const checkSentence = useCheckSentence();
  const passed = block.quality?.passed;
  // Only a script that judged the block gives it a verdict; any other block shows its status.
  const hasVerdict = typeof passed === "boolean";
  const isPassed = hasVerdict && passed;
  const isFailed = (hasVerdict && !passed) || block.status === "rejected";
  const verdict = hasVerdict
    ? t(passed ? "review.passed" : "review.failed")
    : t(`review.block.${block.status}`);
  const tagVariant = isPassed ? "synced" : isFailed ? "failed" : "default";

  function inForceText(coefficient: string): string {
    const previous = inForce?.[coefficient];
    return previous === undefined
      ? t("review.nothingInForce")
      : t("review.inForce", { value: coefficientText(previous) });
  }

  function renderCoefficient([coefficient, value]: [string, number | number[]]) {
    return (
      <View key={coefficient} className="flex-row items-baseline justify-between gap-3">
        <Text className="text-foreground text-[14px]">{coefficient}</Text>
        <View className="shrink items-end">
          <Text className="text-foreground font-mono text-[14px]">{coefficientText(value)}</Text>
          {inForce === undefined ? null : (
            <Text className="text-muted-foreground text-[11px]">{inForceText(coefficient)}</Text>
          )}
        </View>
      </View>
    );
  }

  function renderReason({ text, check }: BlockReason) {
    return (
      <Text key={text} className="text-muted-foreground text-[12px]">
        {check === null ? text : checkSentence(check)}
      </Text>
    );
  }

  return (
    <Card className="gap-2">
      <View className="flex-row items-center justify-between">
        <Text className="text-foreground text-[15px] font-bold">{name}</Text>
        <Tag variant={tagVariant}>{verdict}</Tag>
      </View>
      {Object.entries(block.coefficients ?? {}).map(renderCoefficient)}
      {blockReasons(block).map(renderReason)}
    </Card>
  );
}
