import React, { useRef, useState } from "react";
import { View } from "react-native";
import { toast } from "sonner-native";
import { useConnectedDevice } from "~/features/connection/hooks/use-device-connection";
import { useScanner } from "~/features/connection/hooks/use-scan-manager";
import type { ScanResult } from "~/features/measurement-flow/domain/flow-transitions";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { watchFlowStep } from "~/features/measurement-flow/utils/watch-flow-step";
import { useTranslation } from "~/shared/i18n";
import type { InlineCommandContent } from "~/shared/measurements/flow-node";
import { createLogger } from "~/shared/observability/logger";
import { Button } from "~/shared/ui/Button";
import { Text } from "~/shared/ui/text";

import { resolveInlineCommand } from "@repo/api/transforms/command-payload";

import { StepPage, StepTitle } from "../../step-page";

const log = createLogger("command-node");

interface CommandNodeProps {
  content: InlineCommandContent;
  /** Flow node id (== cell id); keys the result so a downstream branch can read it. */
  nodeId: string;
}

function formatResponse(result: unknown): string {
  if (typeof result === "string") return result;
  try {
    return JSON.stringify(result, null, 2);
  } catch {
    return String(result);
  }
}

export function CommandNode({ content, nodeId }: CommandNodeProps) {
  const { t } = useTranslation("measurementFlow");
  const { executeCommand } = useScanner();
  const { data: device } = useConnectedDevice();
  const { nextStep, setScanResult } = useMeasurementFlowStore();

  const [isRunning, setIsRunning] = useState(false);
  const [response, setResponse] = useState<string>();
  const [error, setError] = useState<string>();

  // A second tap comes before the button is disabled.
  const isRunningRef = useRef(false);

  const handleRun = async () => {
    if (isRunningRef.current) return;
    if (!device) {
      toast.error(t("measurementFlow:commandNode.toast.notConnected"));
      return;
    }
    setError(undefined);
    // Continue belongs to the reply of this run.
    setResponse(undefined);
    isRunningRef.current = true;
    setIsRunning(true);
    const isSameStep = watchFlowStep();
    try {
      const result = await executeCommand(resolveInlineCommand(content));
      if (!isSameStep()) return;
      setResponse(formatResponse(result));
      // Persist so a downstream branch can read this command's output and it
      // uploads as a measurement, mirroring MeasurementNode.
      setScanResult(result as ScanResult | undefined, nodeId);
    } catch (err) {
      if (!isSameStep()) return;
      log.error("command error", { err: (err as Error)?.message });
      setError((err as Error)?.message);
      toast.error(t("measurementFlow:commandNode.toast.error"));
    } finally {
      isRunningRef.current = false;
      setIsRunning(false);
    }
  };

  // A tap in the same moment as Run would go on with the reply of the run before.
  const handleContinue = () => {
    if (!isRunningRef.current) nextStep();
  };

  return (
    <StepPage
      footer={
        <>
          {response !== undefined ? (
            <Button
              title={t("measurementFlow:commandNode.continue")}
              onPress={handleContinue}
              size="lg"
            />
          ) : null}
          <Button
            title={
              isRunning
                ? t("measurementFlow:commandNode.running")
                : t("measurementFlow:commandNode.run")
            }
            onPress={handleRun}
            isDisabled={isRunning}
            variant={response === undefined ? "primary" : "quiet"}
            size={response === undefined ? "lg" : "md"}
          />
        </>
      }
    >
      <View className="gap-4">
        <StepTitle>{t("measurementFlow:commandNode.heading")}</StepTitle>

        <View className="bg-muted rounded-lg p-3.5">
          <Text className="text-foreground font-mono text-[16px]">{content.content}</Text>
        </View>

        {error ? (
          <View className="bg-destructive/10 rounded-lg p-3.5" accessibilityRole="alert">
            <Text className="text-foreground text-[16px]">{error}</Text>
          </View>
        ) : null}

        {response !== undefined ? (
          <View className="gap-1" accessibilityLiveRegion="polite">
            <Text className="text-muted-foreground text-[15px]">
              {t("measurementFlow:commandNode.responseLabel")}
            </Text>
            <View className="bg-muted rounded-lg p-3.5">
              <Text className="text-foreground font-mono text-[16px]">{response}</Text>
            </View>
          </View>
        ) : null}
      </View>
    </StepPage>
  );
}
