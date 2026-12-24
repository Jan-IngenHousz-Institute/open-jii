import { useIsFocused, useRouter, useScrollToTop } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ChevronRight, Play, RotateCcw, ScanLine } from "lucide-react-native";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, View } from "react-native";
import type { ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DayField } from "~/features/home/components/day-field";
import { HomeDiscoverCard } from "~/features/home/components/home-discover-card";
import { HomeGuideLink } from "~/features/home/components/home-guide-link";
import { clock, readingTimes, summaryAt, toMinute } from "~/features/home/day";
import { useLocalClock } from "~/features/home/hooks/use-local-clock";
import { useSunPlace } from "~/features/home/hooks/use-sun-place";
import { useFlowStepInfo } from "~/features/measurement-flow/hooks/use-flow-step-info";
import { useMeasurementFlowStore } from "~/features/measurement-flow/stores/use-measurement-flow-store";
import { useMeasurementCounts } from "~/features/recent-measurements/hooks/use-all-measurements";
import { useMeasurementDetail } from "~/features/recent-measurements/hooks/use-measurement-detail";
import { useReadingsToday } from "~/features/recent-measurements/hooks/use-readings-today";
import { useSaveMeasurementComment } from "~/features/recent-measurements/hooks/use-save-measurement-comment";
import { HeaderDeviceChip } from "~/shared/composition/header-device-chip";
import { readingName } from "~/shared/composition/reading-row";
import { ReadingsError } from "~/shared/composition/readings-error";
import { useTranslation } from "~/shared/i18n";
import { useLastSavedStore } from "~/shared/stores/last-saved-store";
import { Button } from "~/shared/ui/Button";
import { useNarrowHeader } from "~/shared/ui/hooks/use-narrow-header";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { MeasurementQuestionsModal } from "~/shared/ui/measurement/measurement-questions-modal";
import { PageFooter } from "~/shared/ui/page-footer";
import { Text } from "~/shared/ui/text";
import { OpenJiiLogo } from "~/shared/ui/widgets/openjii-logo";

function HomeFooter() {
  const { t } = useTranslation(["common", "measurementFlow"]);
  const router = useRouter();
  const colors = useThemeColors();
  const paused = useMeasurementFlowStore((s) => s.experimentId);
  const label = useMeasurementFlowStore((s) => s.experimentLabel);
  const { currentStep: step, totalSteps: total } = useFlowStepInfo();
  const Icon = paused ? Play : ScanLine;
  return (
    <PageFooter>
      {paused ? (
        <View>
          <Text className="text-foreground text-base font-semibold">
            {label ?? t("measurementFlow:pausedFlow.untitled")}
          </Text>
          <Text className="text-muted-foreground text-sm">
            {t("measurementFlow:pausedFlow.stepOfTotal", { step, total })}
          </Text>
        </View>
      ) : null}
      <Button
        style={{ minHeight: 54 }}
        title={paused ? t("measurementFlow:pausedFlow.action") : t("tabs.measure")}
        icon={<Icon color={colors.primaryForeground} size={22} />}
        onPress={() => (paused ? router.push("/measurement-flow") : router.navigate("/measure"))}
      />
    </PageFooter>
  );
}

export function HomeScreen() {
  const scrollRef = useRef<ScrollViewInstance>(null);
  useScrollToTop(scrollRef);
  const focused = useIsFocused();
  const narrow = useNarrowHeader();
  const paused = useMeasurementFlowStore((s) => Boolean(s.experimentId));
  const { top } = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useTranslation(["home", "common", "recentMeasurements"]);
  const colors = useThemeColors();
  const now = useLocalClock(focused);
  const place = useSunPlace(focused);
  const day = now.toDateString();
  const [selection, choose] = useState<{ day: string; time: number } | null>(null);
  const selected = selection?.day === day ? selection.time : null;
  const { readings, isLoading, isError: isDayError, retry } = useReadingsToday(now);
  const { counts, unsyncedCount, totalCount, isError: isCountError } = useMeasurementCounts();
  const isError = isDayError || isCountError;
  const isFirst = counts !== undefined && totalCount === 0;
  const rows = useMemo(() => readingTimes(readings), [readings]);
  const { count, uploaded, notUploaded, last } = summaryAt(rows, selected);
  const detail = useMeasurementDetail();
  const saveComment = useSaveMeasurementComment();
  const measurement = detail.state.kind === "questions" ? detail.state.measurement : null;
  const { ids, savedAt, clear } = useLastSavedStore();
  const [arrival, setArrival] = useState<{ id: string; at: number }>();
  useEffect(() => {
    if (!focused || !savedAt) return;
    const match = readings.find((r) => ids.includes(r.id));
    if (!match) return;
    const frame = requestAnimationFrame(() => {
      choose(null);
      setArrival({ id: match.id, at: savedAt });
      clear();
    });
    return () => cancelAnimationFrame(frame);
  }, [focused, savedAt, ids, clear, readings]);
  useEffect(() => {
    if (!arrival) return;
    const timer = setTimeout(() => setArrival(undefined), 300);
    return () => clearTimeout(timer);
  }, [arrival]);

  const when = selected === null ? t("day.today") : t("day.by", { time: clock(selected) });
  const unit = t("day.readings", { count });
  const filled = t("day.uploaded", { count: uploaded });
  const hollow = t("recent.notUploaded", { count: notUploaded });
  const earlier = selected === null ? unsyncedCount - notUploaded : 0;
  const recent = () => router.navigate("/recent-measurements");
  const answer = last && readingName(last.reading.questions);
  return (
    <View className="bg-background flex-1">
      {focused && <StatusBar style="light" />}
      <View
        className="bg-brand-chrome flex-row items-center justify-between pl-[22px] pr-2.5"
        style={{ paddingTop: top + 4, paddingBottom: 4 }}
      >
        <OpenJiiLogo height={48} onPicture />
        <View className="min-h-12 shrink justify-center">
          <HeaderDeviceChip onPicture compact={narrow} />
        </View>
      </View>
      <ScrollView
        ref={scrollRef}
        className="flex-1"
        contentContainerStyle={{ flexGrow: 1 }}
        showsVerticalScrollIndicator={false}
      >
        <DayField
          compact={paused}
          place={place}
          rows={rows}
          now={toMinute(now.getTime())}
          selected={selected}
          onSelect={(time) => choose(time === null ? null : { day, time })}
          arrival={arrival}
          spokenSummary={
            isError
              ? t("recentMeasurements:readError.title")
              : isLoading
                ? t("common:loading")
                : `${count} ${unit} ${when}. ${filled}. ${hollow}.`
          }
        />
        <View className="grow justify-center gap-2 px-[22px] pb-4 pt-1">
          {isError ? (
            <ReadingsError onRetry={retry} />
          ) : isLoading ? (
            <ActivityIndicator accessibilityLabel={t("common:loading")} color={colors.primary} />
          ) : (
            <>
              <View className="flex-row flex-wrap items-center gap-x-4">
                <Text
                  className="text-foreground text-[66px] font-bold tabular-nums tracking-tight"
                  maxFontSizeMultiplier={1.3}
                >
                  {count}
                </Text>
                <View>
                  <Text className="text-foreground text-[22px] font-semibold">{unit}</Text>
                  <Text className="text-primary text-lg">{when}</Text>
                </View>
                {selected !== null && (
                  <Button
                    style={{ minHeight: 48 }}
                    title={t("day.now")}
                    variant="quiet"
                    icon={<RotateCcw size={17} color={colors.primary} />}
                    onPress={() => choose(null)}
                  />
                )}
              </View>
              <Pressable
                onPress={recent}
                accessibilityRole="button"
                accessibilityLabel={filled + ". " + hollow}
                accessibilityHint={t("day.recent")}
                className="min-h-[48px] flex-row flex-wrap items-center gap-x-4 gap-y-1 active:opacity-60"
              >
                <View className="flex-row items-center gap-2">
                  <View className="bg-primary h-3 w-3 rounded-full" />
                  <Text className="text-foreground shrink text-base tabular-nums">{filled}</Text>
                </View>
                <View className="flex-row items-center gap-2">
                  <View className="border-primary h-3 w-3 rounded-full border-2" />
                  <Text className="text-foreground shrink text-base tabular-nums">{hollow}</Text>
                </View>
              </Pressable>
              {earlier > 0 && (
                <Button
                  style={{ minHeight: 48 }}
                  variant="secondary"
                  title={t("day.earlier", { count: earlier })}
                  onPress={recent}
                />
              )}
              {last ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void detail.open("questions", last.reading)}
                  className="border-border min-h-12 flex-row items-center gap-3 border-t pt-3 active:opacity-60"
                >
                  <View className="flex-1 gap-1">
                    {Number.isFinite(last.time) && (
                      <Text className="text-primary text-base font-semibold tabular-nums">
                        {t(selected === null ? "day.last" : "day.at", { time: clock(last.time) })}
                      </Text>
                    )}
                    <Text className="text-foreground text-xl font-bold">
                      {last.reading.experimentName}
                    </Text>
                    {answer ? <Text className="text-foreground text-base">{answer}</Text> : null}
                  </View>
                  <ChevronRight color={colors.primary} />
                </Pressable>
              ) : (
                <Text className="border-border text-muted-foreground border-t pt-3 text-base">
                  {selected === null ? t("day.empty") : t("day.before", { time: clock(selected) })}
                </Text>
              )}
              {isFirst && <HomeGuideLink />}
            </>
          )}
          <HomeDiscoverCard />
        </View>
      </ScrollView>
      <HomeFooter />
      {measurement && (
        <MeasurementQuestionsModal
          visible
          measurement={measurement}
          onClose={detail.close}
          onSaveComment={(text) => saveComment(measurement, text)}
        />
      )}
    </View>
  );
}

export default HomeScreen;
