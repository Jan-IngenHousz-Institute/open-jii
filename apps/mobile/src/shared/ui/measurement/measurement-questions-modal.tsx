import { Flag, MessageCircleMore } from "lucide-react-native";
import React, { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import type { StoredMeasurement } from "~/shared/db/measurements-storage";
import { isUnsynced as isUnsyncedStatus } from "~/shared/db/measurements-storage";
import { useTranslation } from "~/shared/i18n";
import { parseQuestions } from "~/shared/measurements/convert-cycle-answers-to-array";
import {
  getCommentFromMeasurementResult,
  getFlagTypeFromMeasurementResult,
} from "~/shared/measurements/measurement-annotations";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { CommentModal } from "~/shared/ui/measurement/comment-modal";
import { SectionHeading } from "~/shared/ui/section-heading";
import { Sheet } from "~/shared/ui/sheet";
import { Text } from "~/shared/ui/text";

interface MeasurementQuestionsModalProps {
  visible: boolean;
  measurement: StoredMeasurement;
  onClose: () => void;
  /** Persists an edited comment; the caller owns where it is stored. */
  onSaveComment: (text: string) => Promise<void>;
  /** Shown above the answers, e.g. why the reading was not uploaded. */
  notice?: React.ReactNode;
  /** Extra sections appended below the answers, e.g. a macro re-run preview. */
  children?: React.ReactNode;
}

export function MeasurementQuestionsModal({
  visible,
  measurement,
  onClose,
  onSaveComment,
  notice,
  children,
}: MeasurementQuestionsModalProps) {
  const colors = useThemeColors();
  const { t, i18n } = useTranslation(["common", "recentMeasurements"]);
  const [commentModalVisible, setCommentModalVisible] = useState(false);

  const measurementResult = measurement.data.measurementResult;
  const questions = parseQuestions(measurement.data.measurementResult);
  const experimentName = measurement.data.metadata.experimentName;
  const protocolName = measurement.data.metadata.protocolName;
  const timestamp = new Date(measurement.data.metadata.timestamp).toLocaleString(i18n.language, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const isUnsynced = isUnsyncedStatus(measurement.status);

  const [currentComment, setCurrentComment] = useState(() =>
    getCommentFromMeasurementResult(measurementResult),
  );
  const currentFlagType = getFlagTypeFromMeasurementResult(measurementResult);

  const handleSaveComment = async (text: string) => {
    await onSaveComment(text);
    setCurrentComment(text);
    setCommentModalVisible(false);
  };

  const headerDetail = useMemo(
    () => (
      <View className="mt-1 gap-1">
        {protocolName && protocolName !== "questions" ? (
          <Text className="text-primary text-base font-medium">{protocolName}</Text>
        ) : null}
        <Text className="text-muted-foreground text-sm tabular-nums">{timestamp}</Text>
      </View>
    ),
    [protocolName, timestamp],
  );

  const headerAction = useMemo(
    () =>
      isUnsynced ? (
        <Pressable
          onPress={() => setCommentModalVisible(true)}
          accessibilityRole="button"
          accessibilityLabel={t("recentMeasurements:commentModal.title")}
          className="h-12 w-12 items-center justify-center active:opacity-60"
        >
          <MessageCircleMore size={20} color={colors.foreground} />
        </Pressable>
      ) : null,
    [isUnsynced, colors, t],
  );

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        size="full"
        title={experimentName}
        headerDetail={headerDetail}
        headerAction={headerAction}
      >
        {notice}

        {(currentFlagType !== null || currentComment !== "") && (
          <View className="mb-4 gap-2">
            <SectionHeading title={t("recentMeasurements:questionsModal.annotationsHeading")} />

            {currentFlagType && (
              <View className="flex-row items-center gap-2">
                <Flag size={14} color={colors.primary} />
                <Text className="text-foreground shrink text-sm font-semibold">
                  {t(`recentMeasurements:flagType.${currentFlagType}`)}
                </Text>
              </View>
            )}

            {currentComment !== "" && (
              <View className="flex-row items-start gap-2">
                <MessageCircleMore size={14} color={colors.primary} style={{ marginTop: 2 }} />
                <Text className="text-foreground flex-1 text-sm">{currentComment}</Text>
              </View>
            )}
          </View>
        )}

        {questions.length === 0 ? (
          <View className="items-center justify-center py-8">
            <Text className="text-muted-foreground text-center">
              {t("recentMeasurements:questionsModal.noQuestionsAnswered")}
            </Text>
          </View>
        ) : (
          <View>
            <SectionHeading title={t("recentMeasurements:questionsModal.questionsHeading")} />
            {questions.map((question, index) => (
              <View key={index} className={cn("gap-1 py-3", index > 0 && "border-border border-t")}>
                {question.question_label ? (
                  <Text className="text-muted-foreground text-sm">
                    {question.question_label.replaceAll("_", " ")}
                  </Text>
                ) : null}
                <Text className="text-foreground text-base">{question.question_text}</Text>
                <Text className="text-primary text-xl font-semibold">
                  {question.question_answer}
                </Text>
              </View>
            ))}
          </View>
        )}

        {children}
      </Sheet>

      <CommentModal
        visible={commentModalVisible}
        initialText={currentComment}
        experimentName={experimentName}
        questions={questions}
        timestamp={measurement.data.metadata.timestamp}
        onSave={handleSaveComment}
        onCancel={() => setCommentModalVisible(false)}
      />
    </>
  );
}
