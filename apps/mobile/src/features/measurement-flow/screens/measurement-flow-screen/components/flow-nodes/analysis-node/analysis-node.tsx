import { CircleCheckBig } from "lucide-react-native";
import React, { useCallback, useMemo, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { useSession } from "~/features/auth/hooks/use-session";
import { MOBILE_PRE_IDENTITY_FAMILY } from "~/features/connection/services/mobile-runtime-support";
import { useScannerCommandExecutorStore } from "~/features/connection/stores/use-scanner-command-executor-store";
import { planScan } from "~/features/connection/utils/plan-scan";
import { useExperiments } from "~/features/experiments/hooks/use-experiments";
import { resolveExperimentName } from "~/features/measurement-flow/domain/experiment-name";
import type { ScanResult } from "~/features/measurement-flow/domain/flow-transitions";
import { useBackStep } from "~/features/measurement-flow/screens/measurement-flow-screen/hooks/use-back-step";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import type { MacroOutput } from "~/features/measurement-flow/utils/process-scan/process-scan";
import { watchFlowStep } from "~/features/measurement-flow/utils/watch-flow-step";
import { useMeasurementUpload } from "~/features/recent-measurements/hooks/use-measurement-upload";
import { useMeasurements } from "~/features/recent-measurements/hooks/use-measurements";
import type { StoredMeasurement } from "~/shared/db/measurements-storage";
import { useTranslation } from "~/shared/i18n";
import { convertCycleAnswersToArray } from "~/shared/measurements/convert-cycle-answers-to-array";
import type { AnalysisContent } from "~/shared/measurements/flow-node";
import { toReadingPreview } from "~/shared/measurements/reading-preview";
import type { ReadingPreview } from "~/shared/measurements/reading-preview";
import { createLogger } from "~/shared/observability/logger";
import { getSyncedLocalISO, getSyncedUtcISO, getTimeSyncState } from "~/shared/time/time-sync";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { CommentModal } from "~/shared/ui/measurement/comment-modal";
import { MeasurementQuestionsModal } from "~/shared/ui/measurement/measurement-questions-modal";
import { Text } from "~/shared/ui/text";

import {
  buildCellNamespace,
  isOutputDataNormalizationError,
} from "@repo/api/transforms/build-cell-namespace";
import { toDeviceContext } from "@repo/api/transforms/device-context";

import { ScanPlan } from "../measurement-node/components/scan-plan";
import { hydrateCells } from "../utils/hydrate-cells";
import { AnalysisActionBar, useScrollToTop } from "./analysis-action-bar";
import { AnalysisMacroResult } from "./analysis-macro-result";
import { AnalysisSummaryCard } from "./analysis-summary-card";

const log = createLogger("analysis-node");

interface AnalysisNodeProps {
  content: AnalysisContent;
  /** Flow node id == workbook cell id of this macro cell. */
  nodeId: string;
}

export function AnalysisNode({ content, nodeId }: AnalysisNodeProps) {
  const { t } = useTranslation("measurementFlow");
  const themeColors = useThemeColors();
  // Resolved once at flow-load (hydrateFlowNodes): cell metadata + derived filename.
  const macro = content.macro;
  const {
    scanResult,
    scanResults,
    nextStep,
    experimentId,
    experimentLabel,
    iterationCount,
    flowNodes,
    cells,
    producerCellId,
    cellOutputs,
    workbookVersionId,
    workbookId,
    workbookRunId,
    setCellOutput,
  } = useMeasurementFlowStore();
  const { experiments } = useExperiments();
  const { session } = useSession();
  const executors = useScannerCommandExecutorStore((s) => s.executors);

  // producerCellId identifies the exact protocol cell that yielded this scan.
  // Multiple workbook cells may intentionally reference the same protocol id,
  // so resolving by protocol id alone would always display the first cell.
  const activeProtocolNode =
    flowNodes.find(
      (node) =>
        node.id === producerCellId && node.type === "measurement" && node.content?.protocolId,
    ) ?? flowNodes.find((node) => node.type === "measurement" && node.content?.protocolId);
  const protocolId = activeProtocolNode?.content?.protocolId;
  const activeProtocolName = activeProtocolNode?.name;

  const experimentName = resolveExperimentName({
    experimentLabel,
    experiments,
    experimentId,
    fallback: t("measurementFlow:analysis.node.defaultExperimentName"),
  });

  // Multi-scan results; falls back to the legacy single scanResult for
  // pre-migration persisted flow snapshots.
  const results = useMemo(
    () => scanResults ?? (scanResult ? [{ device: undefined, result: scanResult }] : []),
    [scanResults, scanResult],
  );
  const isMultiDevice = results.length > 1;

  const timings = useMemo(
    () =>
      results.map(({ device, protocolId: ranProtocolId }) => {
        const node = ranProtocolId
          ? flowNodes.find((n) => n.content?.protocolId === ranProtocolId)
          : activeProtocolNode;
        const identity = device && executors.get(device.id)?.identity;
        return planScan(node?.content?.protocol?.code, identity ?? device);
      }),
    [activeProtocolNode, executors, flowNodes, results],
  );

  const { getCycleAnswers, getAnswer } = useFlowAnswersStore();
  const [measurementComment, setMeasurementComment] = useState("");
  const [commentModalVisible, setCommentModalVisible] = useState(false);
  const [questionsModalVisible, setQuestionsModalVisible] = useState(false);

  const { isUploading, uploadMeasurements } = useMeasurementUpload();
  const { updateMeasurementComment } = useMeasurements();

  // Re-entry guard: taps queued while the JS thread is busy all arrive before
  // isUploading re-renders the button disabled, and each would save a copy. It
  // holds the accepted scan, so a late tap cannot save it again after success;
  // a new scan is a new results array.
  const acceptedResultsRef = useRef<typeof results | null>(null);

  const cycleAnswers = getCycleAnswers(iterationCount);
  const questions = convertCycleAnswersToArray(cycleAnswers, flowNodes);

  // Upstream outputs this macro reads as `ctx.<name>`: question answers, the
  // live scan and prior macro outputs. beforeIndex stops at this cell, so the
  // macro never reads its own (or a later cell's) output.
  const hydratedCells = useMemo(() => {
    const hydrated = hydrateCells(cells, {
      iterationCount,
      getAnswer,
      scanResult,
      scanResults,
      producerCellId,
      cellOutputs,
    });
    return hydrated;
  }, [cells, iterationCount, getAnswer, scanResult, scanResults, producerCellId, cellOutputs]);

  // One device-scoped ctx per rendered result, including that device's
  // upstream measurement and `$device` identity.
  const macroContexts = useMemo<{ ctx: Record<string, unknown>; inputError?: Error }[]>(() => {
    const entries = Array.from(executors.values());
    return results.map(({ device }, index) => {
      const entry = device ? executors.get(device.id) : entries[index];
      const identity =
        entry?.identity ??
        (device
          ? { family: MOBILE_PRE_IDENTITY_FAMILY, name: device.name, deviceId: device.id }
          : entry
            ? {
                family: MOBILE_PRE_IDENTITY_FAMILY,
                name: entry.device.name,
                deviceId: entry.device.id,
              }
            : undefined);
      const selfIndex = hydratedCells.findIndex((c) => c.id === nodeId);
      try {
        const namespace = buildCellNamespace(
          hydratedCells,
          selfIndex >= 0 ? selfIndex : undefined,
          {
            deviceId: device?.id,
            device: identity ? toDeviceContext(identity, index) : undefined,
          },
        );
        return { ctx: namespace.ctx };
      } catch (error) {
        if (!isOutputDataNormalizationError(error)) throw error;
        log.error("macro context normalization failed", {
          error: error.code,
          source: error.source,
          device_id: device?.id,
        });
        return { ctx: {}, inputError: error };
      }
    });
  }, [executors, results, hydratedCells, nodeId]);
  const macroCtxs = macroContexts.map(({ ctx }) => ctx);

  // Per device, for the lists on this phone. Tied to the scan it came from, so
  // a retry can never save the curve of the reading before it.
  const previewsRef = useRef<{ results: typeof results; byIndex: Map<number, ReadingPreview> }>(
    null,
  );

  // Persist the Primary device's macro output so downstream branches/macros can
  // read it. Compare-before-set: the store write rebuilds ctx and re-runs this
  // callback, so an identical output must not write (and loop) again.
  const handleProcessed = useCallback(
    (outputs: MacroOutput[], resultIndex: number) => {
      if (previewsRef.current?.results !== results) {
        previewsRef.current = { results, byIndex: new Map() };
      }
      const preview = toReadingPreview(outputs);
      if (preview) previewsRef.current.byIndex.set(resultIndex, preview);

      if (resultIndex !== 0) return;
      const first = outputs[0];
      if (first === undefined) return;
      const existing = useMeasurementFlowStore.getState().cellOutputs[nodeId];
      if (existing !== undefined && JSON.stringify(existing) === JSON.stringify(first)) return;
      setCellOutput(nodeId, first);
    },
    [nodeId, results, setCellOutput],
  );

  // Capture the display timestamp once so it stays stable across re-renders.
  // The upload handler captures its own fresh timestamp independently.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- scanResult is an intentional trigger to re-capture the timestamp on new scans
  const displayTimestamp = useMemo(() => getSyncedLocalISO(), [scanResult]);

  // Synthetic StoredMeasurement for the live scan preview, not saved yet.
  // status "successful" hides the comment button in the modal.
  const currentMeasurement = useMemo<StoredMeasurement>(
    () => ({
      id: "current",
      status: "successful",
      data: {
        topic: "",
        measurementResult: { ...(scanResult ?? {}), questions },
        metadata: {
          experimentName,
          protocolName: activeProtocolName ?? "",
          timestamp: displayTimestamp,
        },
      },
    }),
    [displayTimestamp, experimentName, questions, activeProtocolName, scanResult],
  );

  const handleUploadMeasurement = async () => {
    if (!experimentId) {
      throw new Error("Missing experiment id");
    }

    if (!protocolId) {
      throw new Error("Missing protocol id");
    }

    if (!workbookRunId) {
      throw new Error("Missing workbook run id");
    }

    if (!workbookVersionId) {
      throw new Error("Missing workbook version id");
    }

    if (!session?.data?.user?.id) {
      throw new Error("Missing user id");
    }

    if (!macro?.id || !macro?.name || !macro?.filename) {
      throw new Error("Missing macro information");
    }

    // Capture timestamp/timezone at upload time so the sync service
    // has had a chance to complete its first sync.
    const timestamp = getSyncedUtcISO();
    const timezone = getTimeSyncState().timezone;

    const isSameStep = watchFlowStep();
    await uploadMeasurements({
      // Dispatch rounds stamped a per-device protocolId/protocolName on each
      // result; the upload publishes those on their own protocol topic.
      results: results.map(
        ({ device, result, protocolId: resultProtocolId, protocolName }, index) => ({
          rawMeasurement: result,
          device,
          protocolId: resultProtocolId,
          protocolName,
          macroContext: macroCtxs[index],
          preview:
            previewsRef.current?.results === results
              ? previewsRef.current.byIndex.get(index)
              : undefined,
        }),
      ),
      timestamp,
      timezone,
      experimentName,
      experimentId,
      protocolId,
      userId: session?.data?.user?.id,
      macro: {
        id: macro.id,
        name: macro.name,
        filename: macro.filename,
      },
      workbookVersionId,
      workbookId,
      workbookRunId,
      questions,
      commentText: measurementComment.trim() || undefined,
      protocolName: activeProtocolName ?? protocolId,
    });
    if (isSameStep()) nextStep();
  };

  const handleAccept = async () => {
    // A branch can lead here without a reading.
    if (results.length === 0 || isUploading || acceptedResultsRef.current === results) {
      return;
    }
    acceptedResultsRef.current = results;

    try {
      await handleUploadMeasurement();
    } catch (err) {
      acceptedResultsRef.current = null;
      log.warn("handleUploadMeasurement failed", { err });
    }
  };

  const goBack = useBackStep();
  // The scan that is being saved, or was saved, can no longer be discarded.
  const handleRetry = () => {
    if (!isUploading && acceptedResultsRef.current !== results) goBack();
  };

  const renderResult = (result: ScanResult | undefined, index: number) => (
    <AnalysisMacroResult
      macro={macro}
      isLoading={false}
      macroId={content.macroId}
      scanResult={result}
      ctx={macroContexts[index]?.ctx}
      inputError={macroContexts[index]?.inputError}
      resultIndex={index}
      onProcessed={handleProcessed}
      onCommentPress={() => setCommentModalVisible(true)}
    />
  );

  const { scrollViewRef, hasScrolled, handleScroll, scrollToTop } = useScrollToTop();

  return (
    <View className="flex-1">
      <ScrollView
        ref={scrollViewRef}
        className="flex-1"
        onScroll={handleScroll}
        scrollEventThrottle={64}
        showsVerticalScrollIndicator={true}
      >
        {/* The bottom leaves room for the button that goes back to the top. */}
        <View className="gap-5 px-[22px] pb-[64px] pt-5">
          <View className="-mb-2 flex-row items-center gap-1.5">
            <CircleCheckBig size={18} color={themeColors.primary} />
            <Text accessibilityRole="header" className="text-foreground text-base font-medium">
              {t("measurementFlow:analysis.node.heading")}
            </Text>
          </View>

          {results.length === 0 ? renderResult(undefined, 0) : null}
          {results.map(({ device, result }, index) => (
            <View key={device?.id ?? index} className="gap-2">
              {isMultiDevice ? (
                <Text className="text-foreground text-lg font-semibold">
                  {t("measurementFlow:analysis.workbookRun.deviceHeading", {
                    index: index + 1,
                    name: device?.name ?? `#${index + 1}`,
                  })}
                </Text>
              ) : null}
              {renderResult(result, index)}
              {isMultiDevice && timings[index] ? <ScanPlan timings={[timings[index]]} /> : null}
            </View>
          ))}

          <AnalysisSummaryCard
            experimentName={experimentName}
            protocolName={
              activeProtocolName ?? t("measurementFlow:analysis.node.defaultProtocolName")
            }
            questions={questions}
            displayTimestamp={displayTimestamp}
            onPress={() => setQuestionsModalVisible(true)}
          />
          {!isMultiDevice && timings[0] ? <ScanPlan timings={[timings[0]]} /> : null}
        </View>
      </ScrollView>

      <AnalysisActionBar
        hasScrolled={hasScrolled}
        isUploading={isUploading}
        canAccept={results.length > 0}
        onScrollToTop={scrollToTop}
        onRetry={handleRetry}
        onUpload={handleAccept}
      />

      <MeasurementQuestionsModal
        visible={questionsModalVisible}
        measurement={currentMeasurement}
        onClose={() => setQuestionsModalVisible(false)}
        onSaveComment={(text) =>
          updateMeasurementComment(currentMeasurement.id, currentMeasurement.data, text)
        }
      />

      <CommentModal
        visible={commentModalVisible}
        initialText={measurementComment}
        experimentName={experimentName}
        questions={questions}
        timestamp={displayTimestamp}
        onSave={(text) => {
          setMeasurementComment(text);
          setCommentModalVisible(false);
        }}
        onCancel={() => setCommentModalVisible(false)}
      />
    </View>
  );
}
