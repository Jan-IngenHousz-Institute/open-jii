import React from "react";
import { useConnectedDevice } from "~/features/connection/hooks/use-device-connection";
import { useDeviceSheetStore } from "~/features/connection/stores/use-device-sheet-store";
import { isApiStatus } from "~/features/experiments/utils/api-error";
import { useExperimentsFlowMeta } from "~/features/measurement-flow/hooks/use-experiments-flow-meta";
import { useLoadExperimentFlow } from "~/features/measurement-flow/hooks/use-load-experiment-flow";
import { useStartFlow } from "~/features/measurement-flow/hooks/use-start-flow";
import { useTranslation } from "~/shared/i18n";
import { Banner } from "~/shared/ui/Banner";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

import type { Experiment } from "@repo/api/domains/experiment/experiment.schema";

interface ExperimentStartActionProps {
  experiment: Pick<Experiment, "id" | "name" | "workbookId" | "workbookVersionId">;
}

export function ExperimentStartAction({ experiment }: ExperimentStartActionProps) {
  const { t } = useTranslation(["experiments", "measurementFlow"]);
  const { isLoading, isPaused, error, isReady, load } = useLoadExperimentFlow(experiment);
  const { meta } = useExperimentsFlowMeta([experiment]);
  const { data: connectedDevice } = useConnectedDevice();
  const startFlow = useStartFlow();
  const needsDevice = !!meta[experiment.id]?.requiresDevice && !connectedDevice;

  const blocker = () => {
    if (!experiment.workbookId || !experiment.workbookVersionId) {
      return t("experiments:detail.noWorkbook");
    }
    if (isReady || isLoading) return null;
    if (isPaused) return t("experiments:detail.needsConnection");
    // A public experiment can pin a private workbook: the read is refused even
    // though the experiment itself is readable.
    if (isApiStatus(error, 403)) return t("experiments:detail.workbookNotShared");
    return t("measurementFlow:flowStates.error");
  };
  const reason = blocker();

  return (
    <>
      {needsDevice ? (
        <Banner
          title={t("measurementFlow:experimentSelection.deviceBannerTitle")}
          body={t("measurementFlow:experimentSelection.deviceBannerBody")}
          actionLabel={t("measurementFlow:experimentSelection.deviceBannerAction")}
          onAction={() => useDeviceSheetStore.getState().open()}
        />
      ) : null}
      {reason ? <Text className="text-muted-foreground text-center text-sm">{reason}</Text> : null}
      <Button
        title={t("experiments:detail.startMeasuring")}
        onPress={() =>
          startFlow({ experimentId: experiment.id, experimentLabel: experiment.name, load })
        }
        isDisabled={!isReady}
        isLoading={isLoading}
      />
    </>
  );
}
