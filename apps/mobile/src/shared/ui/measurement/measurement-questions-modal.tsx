import { BottomSheetModal, BottomSheetScrollView } from "@gorhom/bottom-sheet";
import { Clock, Flag, FlaskConical, MessageCircleMore, X } from "lucide-react-native";
import React, { useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { StoredMeasurement } from "~/shared/db/measurements-storage";
import { isUnsynced as isUnsyncedStatus } from "~/shared/db/measurements-storage";
import { useTranslation } from "~/shared/i18n";
import { parseQuestions } from "~/shared/measurements/convert-cycle-answers-to-array";
import {
  getCommentFromMeasurementResult,
  getFlagTypeFromMeasurementResult,
} from "~/shared/measurements/measurement-annotations";
import { useBottomSheetController } from "~/shared/ui/hooks/use-bottom-sheet-controller";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { CommentModal } from "~/shared/ui/measurement/comment-modal";

interface MeasurementQuestionsModalProps {
  visible: boolean;
  measurement: StoredMeasurement;
  onClose: () => void;
  /** Persists an edited comment; the caller owns where it is stored. */
  onSaveComment: (text: string) => Promise<void>;
  /** Extra sections appended below the answers, e.g. a macro re-run preview. */
  children?: React.ReactNode;
}

export function MeasurementQuestionsModal({
  visible,
  measurement,
  onClose,
  onSaveComment,
  children,
}: MeasurementQuestionsModalProps) {
  const colors = useThemeColors();
  const { t } = useTranslation(["common", "recentMeasurements"]);
  const insets = useSafeAreaInsets();
  const [commentModalVisible, setCommentModalVisible] = useState(false);
  const { sheetRef, renderBackdrop } = useBottomSheetController({ visible });

  const measurementResult = measurement.data.measurementResult;
  const questions = parseQuestions(measurement.data.measurementResult);
  const experimentName = measurement.data.metadata.experimentName;
  const protocolName = measurement.data.metadata.protocolName;
  const timestamp = new Date(measurement.data.metadata.timestamp).toLocaleString();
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

  return (
    <>
      <BottomSheetModal
        ref={sheetRef}
        snapPoints={["100%"]}
        enableDynamicSizing={false}
        backdropComponent={renderBackdrop}
        onDismiss={onClose}
        handleIndicatorStyle={{ backgroundColor: colors.inactive }}
        backgroundStyle={{ backgroundColor: colors.card }}
        topInset={insets.top}
        stackBehavior="push"
      >
        {/* Header */}
        <View className="flex-row items-start justify-between border-b border-border px-4 pt-2 pb-4">
          <View className="mr-3 flex-1">
            <Text className="text-xl font-bold text-on-surface">{experimentName}</Text>

            <View className="mt-2 flex-row flex-wrap items-center gap-2">
              {protocolName && (
                <View
                  className="max-w-full flex-row items-center gap-1 rounded-full px-2.5 py-1"
                  style={{ backgroundColor: colors.brand + "15" }}
                >
                  <FlaskConical size={11} color={colors.brand} />
                  <Text className="shrink text-xs font-semibold" style={{ color: colors.brand }}>
                    {protocolName}
                  </Text>
                </View>
              )}

              <View className="flex-row items-center gap-1">
                <Clock size={11} color={colors.inactive} />
                <Text className="text-xs text-muted-foreground">{timestamp}</Text>
              </View>
            </View>
          </View>

          <View className="flex-row items-center gap-2">
            {isUnsynced && (
              <TouchableOpacity
                onPress={() => setCommentModalVisible(true)}
                className="h-10 min-w-[44px] items-center justify-center rounded-full px-2"
                style={{ backgroundColor: colors.surface }}
                activeOpacity={0.7}
              >
                <MessageCircleMore size={20} color={colors.onSurface} />
              </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={onClose}
              className="h-10 w-10 items-center justify-center rounded-full"
              style={{ backgroundColor: colors.surface }}
              activeOpacity={0.7}
            >
              <X size={20} color={colors.onSurface} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Scrollable Content */}
        <BottomSheetScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            padding: 16,
            paddingBottom: insets.bottom + 16,
          }}
          nestedScrollEnabled
        >
          {(currentFlagType !== null || currentComment !== "") && (
            <View className="mb-4 gap-2">
              <Text className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                {t("recentMeasurements:questionsModal.annotationsHeading")}
              </Text>

              {currentFlagType && (
                <View className="flex-row items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2">
                  <Flag size={14} color={colors.brand} />
                  <Text className="text-sm font-semibold text-on-surface">
                    {t(`recentMeasurements:flagType.${currentFlagType}`)}
                  </Text>
                </View>
              )}

              {currentComment !== "" && (
                <View className="flex-row items-start gap-2 rounded-xl border border-border bg-surface px-3 py-2">
                  <MessageCircleMore size={14} color={colors.brand} style={{ marginTop: 2 }} />
                  <Text className="flex-1 text-sm text-on-surface">{currentComment}</Text>
                </View>
              )}
            </View>
          )}

          {questions.length === 0 ? (
            <View className="items-center justify-center py-8">
              <Text className="text-center text-muted-foreground">
                {t("recentMeasurements:questionsModal.noQuestionsAnswered")}
              </Text>
            </View>
          ) : (
            <View className="gap-2">
              <View className="mb-1 flex-row items-center justify-between">
                <Text className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  {t("recentMeasurements:questionsModal.questionsHeading")}
                </Text>
                <View
                  className="rounded-full px-2 py-0.5"
                  style={{ backgroundColor: colors.surface }}
                >
                  <Text className="text-xs font-semibold text-muted-foreground">
                    {questions.length}
                  </Text>
                </View>
              </View>

              {questions.map((question, index) => (
                <View
                  key={index}
                  className="overflow-hidden rounded-xl border border-border bg-surface"
                >
                  <View className="flex-row items-start gap-3 p-4">
                    <View
                      className="mt-0.5 h-6 w-6 shrink-0 items-center justify-center rounded-full"
                      style={{ backgroundColor: colors.brand + "15" }}
                    >
                      <Text className="text-xs font-bold" style={{ color: colors.brand }}>
                        {index + 1}
                      </Text>
                    </View>

                    <View className="flex-1">
                      <Text className="mb-0.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        {question.question_label}
                      </Text>

                      <Text className="mb-3 text-sm text-on-surface">{question.question_text}</Text>

                      <View
                        className="self-start rounded-lg px-3 py-1.5"
                        style={{ backgroundColor: colors.brand + "12" }}
                      >
                        <Text className="text-sm font-semibold" style={{ color: colors.brand }}>
                          {question.question_answer}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
              ))}
            </View>
          )}

          {children}
        </BottomSheetScrollView>
      </BottomSheetModal>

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
