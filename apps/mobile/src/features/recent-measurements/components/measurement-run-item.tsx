import { ChevronDown, ChevronRight, MessageCircleMore } from "lucide-react-native";
import React, { memo } from "react";
import { Pressable, View } from "react-native";
import { STATUS_ICON } from "~/features/recent-measurements/components/measurement-row-visuals";
import { UploadFailureNote } from "~/features/recent-measurements/components/upload-failure-note";
import type { MeasurementStatus } from "~/features/recent-measurements/hooks/use-all-measurements";
import { uploadFailureMessageKey } from "~/features/recent-measurements/utils/upload-failure-category";
import { readingName, readingTime } from "~/shared/composition/reading-row";
import { useTranslation } from "~/shared/i18n";
import { AnswerData } from "~/shared/measurements/convert-cycle-answers-to-array";
import { cn } from "~/shared/ui/cn";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

interface MeasurementRunItemProps {
  /** Run row id (`run:<dayKey>:<runId>`, see groupMeasurementsByRun), passed back by the toggle. */
  id: string;
  count: number;
  experimentName: string;
  /** Newest measurement in the run. */
  timestamp: string;
  /** Worst-of status across the run. */
  status: MeasurementStatus;
  /** Reason from the run's first failed measurement. */
  failureReason?: string | null;
  questions?: AnswerData[];
  hasComment?: boolean;
  expanded: boolean;
  onToggle: (id: string) => void;
}

/**
 * Collapsed workbook run: one row standing in for every measurement the run
 * produced, expandable into them. Mirrors measurement-item's layout so an
 * expanded run reads as the same list, one level in.
 */
export const MeasurementRunItem = memo(function MeasurementRunItem({
  id,
  count,
  experimentName,
  timestamp,
  status,
  failureReason = null,
  questions,
  hasComment = false,
  expanded,
  onToggle,
}: MeasurementRunItemProps) {
  const colors = useThemeColors();
  const { t } = useTranslation(["common", "recentMeasurements", "experiments"]);
  const answersText = readingName(questions ?? []);
  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <Pressable
      className={cn(
        "border-border min-h-12 flex-row items-start border-t py-4 pl-[22px] pr-[22px]",
        // An open run is tinted so the header plus its children read as one
        // block rather than as more measurement rows.
        expanded ? "bg-secondary" : "bg-background",
      )}
      onPress={() => onToggle(id)}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      // The label replaces the row's children for screen readers, so it must
      // carry what they say: experiment name and how many measurements the
      // run collapses.
      accessibilityLabel={t(
        expanded
          ? "recentMeasurements:accessibility.collapseRun"
          : "recentMeasurements:accessibility.expandRun",
        { name: experimentName, count },
      )}
      // The label above replaces the children, so the failure note below is
      // never announced. A hint carries it without nesting one sentence in
      // another.
      accessibilityHint={
        status === "failed" ? t(uploadFailureMessageKey(failureReason)) : undefined
      }
    >
      <View className="w-7 items-center pt-0.5">
        <Chevron size={18} color={colors.mutedForeground} />
      </View>

      <View className="flex-1">
        <Text className="text-foreground text-xl font-semibold">
          {answersText || experimentName}
        </Text>
        {answersText ? (
          <Text className="text-foreground mt-1 text-sm">{experimentName}</Text>
        ) : null}
        <View className="mt-2 flex-row flex-wrap items-center gap-2">
          <Text className="text-muted-foreground text-sm tabular-nums">
            {readingTime(timestamp)}
          </Text>
          <View className="flex-row items-center gap-1">
            {STATUS_ICON[status](colors)}
            <Text className="text-foreground shrink text-sm">
              {t(`experiments:readings.state.${status}`)}
            </Text>
          </View>
          {hasComment && <MessageCircleMore size={14} color={colors.mutedForeground} />}
          <Text className="text-primary ml-auto text-sm font-medium">
            {t("recentMeasurements:list.runMeasurementCount", { count })}
          </Text>
        </View>

        {status === "failed" && <UploadFailureNote reason={failureReason} />}
      </View>
    </Pressable>
  );
});
