import { clsx } from "clsx";
import React, { useCallback } from "react";
import { View } from "react-native";
import { useMacroOutputs } from "~/features/measurement-flow/hooks/use-macro-outputs";
import { useTranslation } from "~/shared/i18n";
import type { ResolvedMacro } from "~/shared/measurements/flow-node";
import type { MacroOutput } from "~/shared/measurements/macro-output";
import { MeasurementResult } from "~/shared/ui/measurement/measurement-result";
import { Text } from "~/shared/ui/text";

interface AnalysisMacroResultProps {
  macro: ResolvedMacro | undefined;
  isLoading: boolean;
  macroId: string;
  scanResult: object | undefined;
  /** Upstream cell outputs the macro reads as `ctx.<name>`. */
  ctx?: Record<string, unknown>;
  /** Upstream normalization failure surfaced by MeasurementResult. */
  inputError?: Error;
  /** Which device of the round this is. */
  resultIndex: number;
  /** Called with the macro outputs once computed. */
  onProcessed: (outputs: MacroOutput[], resultIndex: number) => void;
  onCommentPress: () => void;
}

export function AnalysisMacroResult({
  macro,
  isLoading,
  macroId,
  scanResult,
  ctx,
  inputError,
  resultIndex,
  onProcessed,
  onCommentPress,
}: AnalysisMacroResultProps) {
  const { t } = useTranslation("measurementFlow");
  // code is undefined only while the resume gate is still re-hydrating.
  const runnableMacro = macro?.code !== undefined ? { ...macro, code: macro.code } : undefined;
  const handleProcessed = useCallback(
    (processed: MacroOutput[]) => onProcessed(processed, resultIndex),
    [onProcessed, resultIndex],
  );
  const {
    outputs,
    isLoading: isRunning,
    error,
  } = useMacroOutputs({
    rawMeasurement: scanResult,
    macro: runnableMacro,
    ctx,
    inputError,
    onProcessed: handleProcessed,
  });

  if (!scanResult) {
    return (
      <View className="py-4">
        <Text className={clsx("mb-2 text-lg font-semibold", "text-foreground")}>
          {t("measurementFlow:analysis.macroResult.noDataTitle")}
        </Text>
        <Text className={clsx("mb-4", "text-muted-foreground")}>
          {t("measurementFlow:analysis.macroResult.noDataMessage")}
        </Text>
      </View>
    );
  }

  if (isLoading) {
    return (
      <View className="py-4">
        <Text className={clsx("mb-2 text-lg font-semibold", "text-foreground")}>
          {t("measurementFlow:analysis.macroResult.loadingMacro")}
        </Text>
      </View>
    );
  }

  if (!macro) {
    return (
      <View className="py-4">
        <Text className={clsx("mb-2 text-lg font-semibold", "text-foreground")}>
          {t("measurementFlow:analysis.macroResult.macroNotFound")}
        </Text>
        <Text className={clsx("mb-4", "text-muted-foreground")}>
          {t("measurementFlow:analysis.macroResult.macroIdLabel", { macroId })}
        </Text>
      </View>
    );
  }

  return (
    <MeasurementResult
      rawMeasurement={scanResult}
      outputs={outputs}
      isLoading={isRunning}
      error={error}
      onCommentPress={onCommentPress}
      size="page"
    />
  );
}
