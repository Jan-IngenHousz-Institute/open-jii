import { cva } from "class-variance-authority";
import { clsx } from "clsx";
import React, { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { AnswerData } from "~/shared/measurements/convert-cycle-answers-to-array";
import { formatTimeAgo } from "~/shared/time/format-time-ago";
import { Button } from "~/shared/ui/Button";
import { Input } from "~/shared/ui/Input";
import { Sheet } from "~/shared/ui/sheet";
import { Text } from "~/shared/ui/text";

const answersValueStyle = cva("flex-1", {
  variants: {
    hasAnswers: {
      true: "",
      false: "italic",
    },
  },
});

interface CommentModalProps {
  visible: boolean;
  initialText: string;
  onSave: (text: string) => void | Promise<void>;
  onCancel: () => void;
  experimentName: string;
  questions: AnswerData[];
  timestamp: string;
}

export function CommentModal({
  visible,
  initialText,
  onSave,
  onCancel,
  experimentName,
  questions,
  timestamp,
}: CommentModalProps) {
  const { t } = useTranslation(["common", "recentMeasurements"]);

  const textRef = useRef(initialText);
  const [inputKey, setInputKey] = useState(0);

  const [prevOpen, setPrevOpen] = useState({ visible, initialText });
  if (prevOpen.visible !== visible || prevOpen.initialText !== initialText) {
    setPrevOpen({ visible, initialText });
    if (visible) setInputKey((key) => key + 1);
  }

  useEffect(() => {
    if (visible) {
      textRef.current = initialText;
    }
  }, [visible, initialText]);

  const handleSave = () => {
    // onSave may be async (persisting to the DB). A rejection — or a
    // synchronous throw — means the save failed; the handler already surfaced
    // that (toast) and kept its state, so swallow it here: the fire-and-forget
    // call must not become an unhandled rejection or escape handleSave, and
    // the modal stays open for a retry. Deferred via .then so a synchronous
    // throw lands in the same catch path.
    void Promise.resolve()
      .then(() => onSave(textRef.current))
      .catch(() => undefined);
  };

  return (
    <Sheet visible={visible} onClose={onCancel} title={t("recentMeasurements:commentModal.title")}>
      <View className="gap-1.5">
        <View className="flex-row items-center">
          <Text className="text-foreground font-semibold">
            {t("recentMeasurements:commentModal.answersLabel")}
          </Text>

          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            className={clsx(
              answersValueStyle({ hasAnswers: questions.length > 0 }),
              "text-muted-foreground",
            )}
          >
            {questions.length === 0
              ? t("recentMeasurements:list.noQuestionsAnswered")
              : questions.map((q) => q.question_answer).join(" | ")}
          </Text>
        </View>
        {experimentName && (
          <View className="flex-row items-center">
            <Text className="text-foreground font-semibold">
              {t("recentMeasurements:commentModal.experimentLabel")}
            </Text>
            <Text numberOfLines={1} ellipsizeMode="tail" className="text-muted-foreground flex-1">
              {experimentName}
            </Text>
          </View>
        )}
        {timestamp && (
          <View className="flex-row items-center">
            <Text className="text-foreground font-semibold">
              {t("recentMeasurements:commentModal.measurementDoneLabel")}
            </Text>
            <Text numberOfLines={1} ellipsizeMode="tail" className="text-muted-foreground flex-1">
              {formatTimeAgo(timestamp, t)}
            </Text>
          </View>
        )}
      </View>
      <Input
        key={inputKey}
        asBottomSheet
        defaultValue={initialText}
        onChangeText={(value) => {
          textRef.current = value;
        }}
        placeholder={t("recentMeasurements:commentModal.placeholder")}
        multiline
        numberOfLines={4}
        textAlignVertical="top"
        style={{ minHeight: 100 }}
        containerStyle={{ marginBottom: 0 }}
      />
      <Button title={t("recentMeasurements:commentModal.saveButton")} onPress={handleSave} />
    </Sheet>
  );
}
