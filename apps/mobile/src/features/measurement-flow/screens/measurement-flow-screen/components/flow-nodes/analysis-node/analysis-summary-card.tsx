import { ChevronRight } from "lucide-react-native";
import { DateTime } from "luxon";
import React from "react";
import { Pressable, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import type { AnswerData } from "~/shared/measurements/convert-cycle-answers-to-array";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface AnalysisSummaryCardProps {
  experimentName: string;
  protocolName?: string;
  questions: AnswerData[];
  displayTimestamp: string;
  onPress: () => void;
}

export function AnalysisSummaryCard({
  experimentName,
  protocolName,
  questions,
  displayTimestamp,
  onPress,
}: AnalysisSummaryCardProps) {
  const { t } = useTranslation("measurementFlow");
  const { mutedForeground } = useThemeColors();

  const rows = [
    { label: t("measurementFlow:analysis.summary.experiment"), value: experimentName },
    ...(protocolName
      ? [{ label: t("measurementFlow:analysis.summary.protocol"), value: protocolName }]
      : []),
    {
      label: t("measurementFlow:analysis.summary.answers"),
      value:
        questions.length === 0
          ? t("measurementFlow:analysis.summary.noQuestionsAnswered")
          : questions.map((q) => q.question_answer).join(" | "),
    },
    {
      label: t("measurementFlow:analysis.summary.date"),
      value: DateTime.fromISO(displayTimestamp).toFormat("d MMMM yyyy, HH:mm"),
    },
  ];

  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="border-border flex-row items-center gap-3 border-t py-4 active:opacity-60"
    >
      <View className="min-w-0 flex-1 gap-1">
        {rows.map(({ label, value }) => (
          <Text key={label} className="text-foreground text-[15px] leading-[21px]">
            <Text className="text-muted-foreground">{label}</Text>
            {value}
          </Text>
        ))}
      </View>
      <ChevronRight size={18} color={mutedForeground} />
    </Pressable>
  );
}
