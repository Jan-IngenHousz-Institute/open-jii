import React from "react";
import { View } from "react-native";
import { canSendAgain } from "~/features/calibration/domain/calibration-refusal";
import type {
  CalibrationSessionState,
  SessionEnd,
} from "~/features/calibration/domain/calibration-session";
import {
  canWriteAgain,
  isSessionComplete,
  replacedBeforeWriting,
  replacedOnSensor,
} from "~/features/calibration/domain/calibration-session";
import { useRefusalSentence } from "~/features/calibration/hooks/use-refusal-sentence";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Card } from "~/shared/ui/Card";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

import type { CoefficientWriteResult } from "@repo/iot";

interface CalibrationSessionEndProps {
  state: CalibrationSessionState;
  /** Records the same write again; the session holds everything its report carries. */
  onRetryReport: () => void;
  /** Sends the kept readings again, so a failed upload never costs a rerun. */
  onRetrySubmit: () => void;
  /** Goes back to confirming the sensor, then writes the same calibration again. */
  onWriteAgain: () => void;
}

/** How the session ended; only a run written in full and on record reads as done. */
export function CalibrationSessionEnd({
  state,
  onRetryReport,
  onRetrySubmit,
  onWriteAgain,
}: CalibrationSessionEndProps) {
  const { t } = useTranslation("calibration");
  const refusalSentence = useRefusalSentence();
  const { end, standing } = state;
  const isComplete = isSessionComplete(state);
  const canRetryReport = end?.kind === "unrecorded" && canSendAgain(end.refusal);
  const replaced = replacedOnSensor(state);
  const leftOut = replacedBeforeWriting(state);
  const canRetrySubmit = end?.kind === "unsubmitted" && state.readings !== null;

  function endSentences(ending: SessionEnd): string[] {
    switch (ending.kind) {
      case "failed":
        return [t("end.failed", { message: ending.message })];
      case "refused":
        return [t("end.refused"), refusalSentence(ending.refusal)];
      case "unsubmitted":
        return [t("end.unsubmitted"), refusalSentence(ending.refusal)];
      case "unrecorded":
        return ending.reach === "written"
          ? [t("end.unrecorded"), refusalSentence(ending.refusal)]
          : [t(`end.${ending.reach}`), t("end.notRecorded"), refusalSentence(ending.refusal)];
      case "replaced": {
        const isRestToTell = ending.reach !== null && ending.reach !== "written";
        return isRestToTell ? [t(`end.${ending.reach}`)] : [];
      }
      default:
        return [t(`end.${ending.kind}`)];
    }
  }

  function renderSentence(sentence: string) {
    return (
      <Text
        key={sentence}
        className={cn("text-[14px]", isComplete ? "text-foreground" : "text-destructive")}
      >
        {sentence}
      </Text>
    );
  }

  function renderBlock([block, result]: [string, CoefficientWriteResult]) {
    return (
      <View key={block}>
        <Text className="text-muted-foreground text-[13px]">
          {t(result.verified ? "end.blockVerified" : "end.blockNotVerified", { block })}
        </Text>
        {result.earlierValues === undefined ? null : (
          <Text className="text-foreground text-[13px]">
            {t(`end.earlierValues.${result.earlierValues}`)}
          </Text>
        )}
        {result.error === undefined ? null : (
          <Text className="text-muted-foreground text-[13px]">{result.error}</Text>
        )}
      </View>
    );
  }

  return (
    <Card className="gap-3">
      {end === null ? null : endSentences(end).map(renderSentence)}
      {replaced.length === 0
        ? null
        : renderSentence(
            t("end.replaced", { count: replaced.length, blocks: replaced.join(", ") }),
          )}
      {leftOut.length === 0
        ? null
        : renderSentence(
            t("confirm.replaced", { count: leftOut.length, blocks: leftOut.join(", ") }),
          )}
      {standing === null ? null : (
        <View className="gap-1">{Object.entries(standing).map(renderBlock)}</View>
      )}
      {canRetryReport ? (
        <Button title={t("end.retryReport")} variant="primary" onPress={onRetryReport} />
      ) : null}
      {canWriteAgain(state) ? (
        <Button
          title={t("end.writeAgain")}
          variant={canRetryReport ? "outline" : "primary"}
          onPress={onWriteAgain}
        />
      ) : null}
      {canRetrySubmit ? (
        <Button title={t("end.retrySubmit")} variant="primary" onPress={onRetrySubmit} />
      ) : null}
    </Card>
  );
}
