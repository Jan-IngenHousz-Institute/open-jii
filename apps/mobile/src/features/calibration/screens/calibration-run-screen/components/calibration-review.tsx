import React from "react";
import { View } from "react-native";
import { CalibrationBlockCard } from "~/features/calibration/components/calibration-block-card";
import type { CalibrationRefusal } from "~/features/calibration/domain/calibration-refusal";
import { isApprovable } from "~/features/calibration/domain/calibration-session";
import { useRefusalSentence } from "~/features/calibration/hooks/use-refusal-sentence";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

import type {
  ActiveDeviceCalibration,
  CalibrationBlock,
  CalibrationRun,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

interface CalibrationReviewProps {
  run: CalibrationRun;
  /**
   * What the sensor runs on now, which each new coefficient is read against. Null when nothing is
   * in force, undefined until that is known.
   */
  active: ActiveDeviceCalibration | null | undefined;
  isDeciding: boolean;
  /** Why the last decision went unanswered, when it can be made again. */
  decisionFailure: CalibrationRefusal | null;
  onApprove: (runId: string) => void;
  onReject: (runId: string) => void;
}

/** The fit the server computed and its verdict, then the operator's decision. */
export function CalibrationReview({
  run,
  active,
  isDeciding,
  decisionFailure,
  onApprove,
  onReject,
}: CalibrationReviewProps) {
  const { t } = useTranslation("calibration");
  const refusalSentence = useRefusalSentence();
  const isComputed = run.status === "computed";
  const isTestRun = run.definitionVersionId === null;
  const canApprove = isApprovable(run) && !isDeciding;

  function approve() {
    onApprove(run.id);
  }

  function reject() {
    onReject(run.id);
  }

  function inForceFor(name: string) {
    return active === undefined ? undefined : (active?.blocks[name]?.coefficients ?? null);
  }

  function renderBlock([name, block]: [string, CalibrationBlock]) {
    return <CalibrationBlockCard key={name} name={name} block={block} inForce={inForceFor(name)} />;
  }

  return (
    <View className="gap-3">
      <Text className="text-foreground text-[16px] font-bold">{t("review.title")}</Text>
      {isComputed ? null : (
        <View className="gap-1">
          <Text className="text-destructive text-[13px]">{t("review.computeFailed")}</Text>
          {run.errorMessage === null ? null : (
            <Text className="text-muted-foreground font-mono text-[12px]">{run.errorMessage}</Text>
          )}
        </View>
      )}
      {isTestRun ? (
        <Text className="text-destructive text-[13px]">{t("review.testRun")}</Text>
      ) : null}
      {Object.entries(run.blocks ?? {}).map(renderBlock)}
      {decisionFailure === null ? null : (
        <Text className="text-destructive text-[13px]">{refusalSentence(decisionFailure)}</Text>
      )}
      {isComputed ? (
        <View className="gap-2">
          <Button
            title={t("review.approve")}
            variant="primary"
            onPress={approve}
            isDisabled={!canApprove}
            isLoading={isDeciding}
          />
          <Button
            title={t("review.reject")}
            variant="outline"
            onPress={reject}
            isDisabled={isDeciding}
          />
        </View>
      ) : null}
    </View>
  );
}
