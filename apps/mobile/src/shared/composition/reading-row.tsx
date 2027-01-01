import { MessageCircleMore } from "lucide-react-native";
import React, { memo } from "react";
import { Pressable, View } from "react-native";
import { STATUS_ICON } from "~/features/recent-measurements/components/measurement-row-visuals";
import { ReadingCurve } from "~/features/recent-measurements/components/reading-curve";
import { uploadFailureMessageKey } from "~/features/recent-measurements/utils/upload-failure-category";
import type { MeasurementStatus } from "~/shared/db/measurement-status";
import { useTranslation } from "~/shared/i18n";
import type { AnswerData } from "~/shared/measurements/convert-cycle-answers-to-array";
import type { ReadingPreview } from "~/shared/measurements/reading-preview";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

function hasAnswer(q: AnswerData) {
  return typeof q?.question_answer === "string" && q.question_answer.trim() !== "";
}

// Only the workbook knows what the answer identifies. Keep its own label.
export function readingName(questions: readonly AnswerData[]): string {
  const first = questions.find(hasAnswer);
  if (!first) return "";
  const answer = first.question_answer.trim();
  const raw = typeof first.question_label === "string" ? first.question_label.trim() : "";
  const label = raw.replaceAll("_", " ");
  const prefix = answer.toLowerCase();
  if (
    !label ||
    prefix === label.toLowerCase() ||
    prefix.startsWith(label.toLowerCase() + " ") ||
    prefix.startsWith(label.toLowerCase() + "-")
  )
    return answer;
  return label.charAt(0).toUpperCase() + label.slice(1) + " " + answer;
}

/** What tells readings apart when they share the answer in their name. */
export function otherAnswers(questions: readonly AnswerData[]): string {
  return questions
    .filter(hasAnswer)
    .slice(1)
    .map((q) => q.question_answer)
    .join(" · ");
}

export function readingTime(timestamp: string) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "";
  return (
    String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0")
  );
}

export interface ReadingRowProps {
  id: string;
  timestamp: string;
  experimentName: string;
  protocolName?: string;
  status: MeasurementStatus;
  failureReason?: string | null;
  questions?: AnswerData[];
  onPress?: (id: string) => void;
  hasComment?: boolean;
  indented?: boolean;
  inExperiment?: boolean;
  preview?: ReadingPreview;
}

export const ReadingRow = memo(function ReadingRow({
  id,
  timestamp,
  experimentName,
  protocolName,
  status,
  failureReason,
  questions = [],
  onPress,
  hasComment,
  indented,
  inExperiment,
  preview,
}: ReadingRowProps) {
  const { t } = useTranslation(["experiments", "recentMeasurements"]);
  const colors = useThemeColors();
  const trace = preview?.trace;
  const value = preview?.value;
  const fallback = protocolName && protocolName !== "questions" ? protocolName : experimentName;
  const title = readingName(questions) || fallback;
  const context = inExperiment || title === experimentName ? "" : experimentName;
  const answers = otherAnswers(questions);
  const time = readingTime(timestamp);
  const state = t(`experiments:readings.state.${status}`);
  const failure = status === "failed" ? t(uploadFailureMessageKey(failureReason ?? null)) : "";
  const spoken = [
    title,
    context,
    answers,
    time,
    trace && t("recentMeasurements:accessibility.curve", { name: trace.name }),
    value && value.name + " " + value.value,
    state,
    failure,
    hasComment && t("recentMeasurements:accessibility.comment"),
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Pressable
      onPress={() => onPress?.(id)}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      className={cn(
        "min-h-12 pr-[22px] active:opacity-60",
        indented ? "bg-secondary/50 pl-10" : "bg-background pl-[22px]",
      )}
    >
      <View className="border-border gap-1 border-t py-4">
        <View className="flex-row flex-wrap items-center justify-between gap-3">
          <View style={{ flexGrow: 1, flexBasis: 140 }} className="gap-1">
            <Text className="text-foreground text-xl font-semibold">{title}</Text>
            {context ? <Text className="text-foreground text-sm">{context}</Text> : null}
            {answers ? <Text className="text-primary text-base font-medium">{answers}</Text> : null}
          </View>
          {trace ? (
            <View className="w-[136px]">
              <ReadingCurve values={trace.values} />
            </View>
          ) : value ? (
            <View className="max-w-full">
              <Text className="text-primary text-2xl font-semibold tabular-nums">
                {value.value}
              </Text>
              <Text className="text-foreground text-sm">{value.name}</Text>
            </View>
          ) : null}
        </View>
        <View className="mt-1 flex-row flex-wrap items-center gap-x-3 gap-y-1">
          <Text className="text-muted-foreground text-sm tabular-nums">{time}</Text>
          <View className="flex-row items-center gap-1">
            {STATUS_ICON[status](colors)}
            <Text
              className={cn(
                "shrink text-sm font-medium",
                status === "successful"
                  ? "text-primary"
                  : status === "pending"
                    ? "text-status-stale-foreground"
                    : "text-foreground",
              )}
            >
              {state}
            </Text>
          </View>
          {hasComment && <MessageCircleMore size={15} color={colors.mutedForeground} />}
          {trace && value ? (
            <Text className="text-primary ml-auto text-sm font-semibold tabular-nums">
              {value.name} {value.value}
            </Text>
          ) : null}
        </View>
        {failure ? <Text className="text-foreground mt-1 text-sm">{failure}</Text> : null}
      </View>
    </Pressable>
  );
});
