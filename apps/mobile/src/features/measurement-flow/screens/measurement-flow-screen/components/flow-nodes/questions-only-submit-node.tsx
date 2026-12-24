import { Flag, MessageCircleMore } from "lucide-react-native";
import React, { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useSession } from "~/features/auth/hooks/use-session";
import { useExperiments } from "~/features/experiments/hooks/use-experiments";
import { resolveExperimentName } from "~/features/measurement-flow/domain/experiment-name";
import { useFinishFlow } from "~/features/measurement-flow/hooks/use-finish-flow";
import { useFlowAnswersStore } from "~/features/measurement-flow/stores/use-flow-answers-store";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { useQuestionsUpload } from "~/features/recent-measurements/hooks/use-questions-upload";
import { useTranslation } from "~/shared/i18n";
import { convertCycleAnswersToArray } from "~/shared/measurements/convert-cycle-answers-to-array";
import { FLAG_TYPE_LABELS } from "~/shared/measurements/measurement-annotations";
import { createLogger } from "~/shared/observability/logger";
import { getSyncedLocalISO, getSyncedUtcISO, getTimeSyncState } from "~/shared/time/time-sync";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { CommentModal } from "~/shared/ui/measurement/comment-modal";
import { FlagTypeModal } from "~/shared/ui/measurement/flag-type-modal";
import { Text } from "~/shared/ui/text";

import type { ExperimentAnnotationFlagType } from "@repo/api/domains/experiment/data-annotations/experiment-data-annotations.schema";

import { StepPage } from "../step-page";
import { ReadyState } from "./measurement-node/components/ready-state";

const log = createLogger("questions-submit");

export function QuestionsOnlySubmitNode() {
  const {
    experimentId,
    experimentLabel,
    iterationCount,
    flowNodes,
    workbookRunId,
    workbookVersionId,
    dismissQuestionsSubmit,
    navigateToQuestionFromOverview,
  } = useMeasurementFlowStore();
  const finishAndExit = useFinishFlow();
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");
  const { experiments } = useExperiments();
  const { session } = useSession();
  const { getCycleAnswers } = useFlowAnswersStore();
  const { isUploading, uploadQuestions } = useQuestionsUpload();

  const [commentModalVisible, setCommentModalVisible] = useState(false);
  const [flagPickerVisible, setFlagPickerVisible] = useState(false);
  const [measurementComment, setMeasurementComment] = useState("");
  const [flagType, setFlagType] = useState<ExperimentAnnotationFlagType | null>(null);

  const trimmedComment = measurementComment.trim();

  const displayTimestamp = useRef<string>(getSyncedLocalISO()).current;

  const experimentName = resolveExperimentName({
    experimentLabel,
    experiments,
    experimentId,
    fallback: t("measurementFlow:questionsSubmit.defaultExperimentName"),
  });

  const cycleAnswers = getCycleAnswers(iterationCount);
  const questions = convertCycleAnswersToArray(cycleAnswers, flowNodes);

  const canUpload = Boolean(experimentId && session?.data?.user?.id);

  // Both buttons save the same answers, and a tap can come before they are disabled.
  const savedRunRef = useRef<string>(undefined);

  const isSavedOrSaving = () => !!workbookRunId && savedRunRef.current === workbookRunId;

  // What is being saved can no longer be changed.
  const unlessSaving =
    <T extends unknown[]>(change: (...args: T) => void) =>
    (...args: T) => {
      if (!isSavedOrSaving()) change(...args);
    };

  const saveOnce = async (goOn: () => void) => {
    if (!workbookRunId || isSavedOrSaving()) return;
    savedRunRef.current = workbookRunId;
    let isSaved = false;
    try {
      isSaved = await handleUpload();
    } finally {
      if (!isSaved) savedRunRef.current = undefined;
    }
    // Saving can take a while. A flow that was started since then stays as it is.
    if (isSaved && useMeasurementFlowStore.getState().workbookRunId === workbookRunId) goOn();
  };

  const handleUpload = async (): Promise<boolean> => {
    log.info("handleUpload invoked", { hasComment: Boolean(trimmedComment), flagType });
    if (!experimentId) {
      log.warn("handleUpload missing experimentId");
      return false;
    }
    if (!session?.data?.user?.id) {
      log.warn("handleUpload missing user id");
      return false;
    }
    if (!workbookRunId) {
      log.warn("handleUpload missing workbook run id");
      return false;
    }
    if (!workbookVersionId) {
      log.warn("handleUpload missing workbook version id");
      return false;
    }

    const timestamp = getSyncedUtcISO();
    const timezone = getTimeSyncState().timezone;

    await uploadQuestions({
      timestamp,
      timezone,
      experimentName,
      experimentId,
      userId: session.data.user.id,
      questions,
      commentText: trimmedComment || undefined,
      flagType,
      workbookRunId,
      workbookVersionId,
    });

    log.info("handleUpload returned");
    return true;
  };

  return (
    <StepPage
      footer={
        <>
          <Button
            title={
              isUploading
                ? t("measurementFlow:questionsSubmit.uploading")
                : t("measurementFlow:questionsSubmit.submitContinue")
            }
            onPress={() =>
              saveOnce(dismissQuestionsSubmit).catch((e) =>
                log.error("handler failed", { err: (e as Error)?.message }),
              )
            }
            isDisabled={isUploading || !canUpload}
            size="lg"
          />
          <Button
            title={t("measurementFlow:questionsSubmit.finish")}
            onPress={() =>
              saveOnce(finishAndExit).catch((e) =>
                log.error("handler failed", { err: (e as Error)?.message }),
              )
            }
            isDisabled={isUploading || !canUpload}
            variant="quiet"
          />
        </>
      }
    >
      <ReadyState onCardPress={unlessSaving(navigateToQuestionFromOverview)} />
      <View className="border-border flex-row flex-wrap gap-x-6 border-t">
        <Pressable
          accessibilityRole="button"
          onPress={unlessSaving(() => setCommentModalVisible(true))}
          className="min-h-[56px] flex-row items-center gap-1.5 active:opacity-70"
        >
          <MessageCircleMore
            size={18}
            color={trimmedComment ? colors.foreground : colors.mutedForeground}
          />
          <Text className={trimmedComment ? "text-foreground" : "text-muted-foreground"}>
            {trimmedComment
              ? t("measurementFlow:questionsSubmit.editComment")
              : t("measurementFlow:questionsSubmit.addComment")}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          onPress={unlessSaving(() => setFlagPickerVisible(true))}
          className="min-h-[56px] flex-row items-center gap-1.5 active:opacity-70"
        >
          <Flag size={18} color={flagType ? colors.destructive : colors.mutedForeground} />
          <Text className={flagType ? "text-foreground" : "text-muted-foreground"}>
            {flagType ? FLAG_TYPE_LABELS[flagType] : t("measurementFlow:questionsSubmit.flag")}
          </Text>
        </Pressable>
      </View>

      <FlagTypeModal
        visible={flagPickerVisible}
        selected={flagType}
        onSelect={(type) => {
          setFlagType(type);
          setFlagPickerVisible(false);
        }}
        onCancel={() => setFlagPickerVisible(false)}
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
    </StepPage>
  );
}
