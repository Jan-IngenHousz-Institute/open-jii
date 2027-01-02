import React from "react";
import { useWindowDimensions } from "react-native";
import { useMeasurementCapture } from "~/features/measurement-flow/hooks/use-measurement-capture";
import { openAnswer } from "~/features/measurement-flow/services/flow-actions";
import { useTranslation } from "~/shared/i18n";
import type { MeasurementContent } from "~/shared/measurements/flow-node";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

import { protocolRequiresInteraction } from "@repo/iot";

import { StepPage, StepTitle } from "../../step-page";
import { DeviceScanProgressList } from "./components/device-scan-progress-list";
import { ErrorState } from "./components/error-state";
import { NoDeviceState } from "./components/no-device-state";
import { ReadyState } from "./components/ready-state";
import { ScanningState } from "./components/scanning-state";

const NOTE_AT_BUTTON_FONT_SCALE = 1.4;

interface MeasurementNodeProps {
  content: MeasurementContent;
  /** Flow node id (== cell id); keys the result so a downstream branch can read it. */
  nodeId: string;
}

export function MeasurementNode({ content, nodeId }: MeasurementNodeProps) {
  const { t } = useTranslation("measurementFlow");
  const {
    device,
    protocol,
    isScanning,
    deviceStates,
    lastRound,
    succeededCount,
    startScan,
    cancelScan,
    completeWithSuccesses,
    openDeviceSheet,
    scanProgress,
    scanStartedAt,
    plannedTimings,
  } = useMeasurementCapture(content, nodeId);

  const { fontScale } = useWindowDimensions();
  const isMeasuring = isScanning || (!!lastRound && lastRound.failures.length === 0);

  if (!device) {
    return <NoDeviceState />;
  }

  if (!isScanning && lastRound && lastRound.failures.length > 0) {
    // Every device failed: nothing to continue with.
    if (succeededCount === 0) {
      return (
        <StepPage
          footer={
            <>
              <Button
                title={t("measurementFlow:measurementNode.retryMeasurement")}
                onPress={startScan}
                size="lg"
              />
              <Button
                title={t("measurementFlow:measurementNode.connectToDevice")}
                onPress={openDeviceSheet}
                variant="quiet"
              />
            </>
          }
        >
          <ErrorState error={lastRound.failures[0].error} />
        </StepPage>
      );
    }

    // Partial failure: some devices have a measurement, some don't.
    return (
      <StepPage
        footer={
          <>
            <Button
              title={t("measurementFlow:measurementNode.multiScan.continueWithSuccessful", {
                count: succeededCount,
              })}
              onPress={completeWithSuccesses}
              size="lg"
            />
            <Button
              title={t("measurementFlow:measurementNode.multiScan.retryFailed")}
              onPress={startScan}
              variant="quiet"
            />
          </>
        }
      >
        <StepTitle className="pb-3">
          {t("measurementFlow:measurementNode.multiScan.partialTitle", {
            failed: lastRound.failures.length,
            total: lastRound.failures.length + succeededCount,
          })}
        </StepTitle>
        <DeviceScanProgressList deviceStates={deviceStates} />
      </StepPage>
    );
  }

  if (isMeasuring) {
    return (
      <StepPage
        footer={
          <Button
            title={t("measurementFlow:measurementNode.cancelMeasurement")}
            onPress={cancelScan}
            variant="secondary"
            size="lg"
          />
        }
      >
        <ScanningState
          protocolName={protocol?.name}
          deviceStates={deviceStates}
          progress={scanProgress}
          scanStartedAt={scanStartedAt}
          requiresInteraction={protocol?.code ? protocolRequiresInteraction(protocol.code) : false}
        />
      </StepPage>
    );
  }

  const privacyNote = (
    <Text className="text-muted-foreground pb-2 text-[14px]">
      {t("measurementFlow:measurementNode.privacyNote")}
    </Text>
  );
  // Next to the button it is always in view, but large text would leave no room for the answers.
  const isNoteAtButton = fontScale <= NOTE_AT_BUTTON_FONT_SCALE;

  return (
    <StepPage
      footer={
        <>
          {isNoteAtButton && privacyNote}
          <Button
            title={t("measurementFlow:measurementNode.startMeasurement")}
            onPress={startScan}
            size="lg"
          />
        </>
      }
    >
      {!isNoteAtButton && privacyNote}
      <ReadyState timings={plannedTimings} onCardPress={openAnswer} />
    </StepPage>
  );
}
