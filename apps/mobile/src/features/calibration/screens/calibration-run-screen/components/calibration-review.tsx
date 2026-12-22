import React from "react";
import { Text, View } from "react-native";
import { CalibrationBlockCard } from "~/features/calibration/components/calibration-block-card";
import { isApprovable } from "~/features/calibration/domain/calibration-session";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";

import type {
  ActiveDeviceCalibration,
  CalibrationBlock,
  CalibrationRun,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

interface CalibrationReviewProps {
  run: CalibrationRun;
  /** What the sensor runs on now, which each new coefficient is read against. */
  active: ActiveDeviceCalibration | null;
  isDeciding: boolean;
  onApprove: (runId: string) => void;
  onReject: (runId: string) => void;
}

/** The fit the server computed and its verdict, then the operator's decision. */
export function CalibrationReview({
  run,
  active,
  isDeciding,
  onApprove,
  onReject,
}: CalibrationReviewProps) {
  const { t } = useTranslation("calibration");
  const isComputed = run.status === "computed";
  const isTestRun = run.definitionVersionId === null;
  const canApprove = isApprovable(run) && !isDeciding;

  function approve() {
    onApprove(run.id);
  }

  function reject() {
    onReject(run.id);
  }

  function renderBlock([name, block]: [string, CalibrationBlock]) {
    return (
      <CalibrationBlockCard
        key={name}
        name={name}
        block={block}
        inForce={active?.blocks[name]?.coefficients}
      />
    );
  }

  return (
    <View className="gap-3">
      <Text className="text-on-surface text-[16px] font-bold">{t("review.title")}</Text>
      {isComputed ? null : (
        <View className="gap-1">
          <Text className="text-error text-[13px]">{t("review.computeFailed")}</Text>
          {run.errorMessage === null ? null : (
            <Text className="text-muted-body font-mono text-[12px]">{run.errorMessage}</Text>
          )}
        </View>
      )}
      {isTestRun ? <Text className="text-error text-[13px]">{t("review.testRun")}</Text> : null}
      {Object.entries(run.blocks ?? {}).map(renderBlock)}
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
