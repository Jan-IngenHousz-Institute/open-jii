import React from "react";
import { Text, View } from "react-native";
import type {
  CalibrationSessionState,
  SessionEnd,
} from "~/features/calibration/domain/calibration-session";
import { isSessionComplete } from "~/features/calibration/domain/calibration-session";
import { useRefusalSentence } from "~/features/calibration/hooks/use-refusal-sentence";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Card } from "~/shared/ui/Card";

import type { DeviceCalibration } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationWriteResults, CoefficientWriteResult } from "@repo/iot";

interface CalibrationSessionEndProps {
  state: CalibrationSessionState;
  onRetryReport: (
    calibration: DeviceCalibration,
    writeId: string,
    results: CalibrationWriteResults,
  ) => void;
}

/** How the session ended; only a run written in full and on record reads as done. */
export function CalibrationSessionEnd({ state, onRetryReport }: CalibrationSessionEndProps) {
  const { t } = useTranslation("calibration");
  const refusalSentence = useRefusalSentence();
  const { end, calibration, writeId, writeResults } = state;
  const isComplete = isSessionComplete(state);
  const canRetryReport =
    end?.kind === "unrecorded" && calibration !== null && writeId !== null && writeResults !== null;

  function endSentences(ending: SessionEnd): string[] {
    switch (ending.kind) {
      case "failed":
        return [t("end.failed", { message: ending.message })];
      case "refused":
        return [t("end.refused"), refusalSentence(ending.refusal)];
      case "unrecorded":
        return [t("end.unrecorded"), refusalSentence(ending.refusal)];
      default:
        return [t(`end.${ending.kind}`)];
    }
  }

  function retryReport() {
    if (calibration === null || writeId === null || writeResults === null) return;
    onRetryReport(calibration, writeId, writeResults);
  }

  function renderSentence(sentence: string) {
    return (
      <Text
        key={sentence}
        className={isComplete ? "text-on-surface text-[14px]" : "text-error text-[14px]"}
      >
        {sentence}
      </Text>
    );
  }

  function renderBlock([block, result]: [string, CoefficientWriteResult]) {
    return (
      <Text key={block} className="text-muted-body text-[13px]">
        {t(result.verified ? "end.blockVerified" : "end.blockNotVerified", { block })}
        {result.error === undefined ? "" : `: ${result.error}`}
      </Text>
    );
  }

  return (
    <Card className="gap-3">
      {end === null ? null : endSentences(end).map(renderSentence)}
      {writeResults === null ? null : (
        <View className="gap-1">{Object.entries(writeResults).map(renderBlock)}</View>
      )}
      {canRetryReport ? (
        <Button title={t("end.retryReport")} variant="primary" onPress={retryReport} />
      ) : null}
    </Card>
  );
}
