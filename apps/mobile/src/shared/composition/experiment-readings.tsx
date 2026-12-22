import { FlashList } from "@shopify/flash-list";
import type { FlashListRef } from "@shopify/flash-list";
import React, { useCallback, useMemo, useRef } from "react";
import { ActivityIndicator, View } from "react-native";
import { BarleyEdge } from "~/features/recent-measurements/components/barley-edge";
import { MeasurementItem as Reading } from "~/features/recent-measurements/components/measurement-item";
import { MeasurementsDayHeader } from "~/features/recent-measurements/components/measurements-day-header";
import { MeasurementsModals } from "~/features/recent-measurements/components/measurements-modals";
import {
  ReadingArrival,
  useReadingArrival,
} from "~/features/recent-measurements/components/reading-arrival";
import type {
  ExperimentMeasurementsOnPhone,
  MeasurementItem,
} from "~/features/recent-measurements/hooks/use-all-measurements";
import { useMeasurementDetail } from "~/features/recent-measurements/hooks/use-measurement-detail";
import { useSaveMeasurementComment } from "~/features/recent-measurements/hooks/use-save-measurement-comment";
import type { MeasurementDaySection } from "~/features/recent-measurements/utils/group-measurements-by-day";
import { groupMeasurementsByDay } from "~/features/recent-measurements/utils/group-measurements-by-day";
import { ReadingsError } from "~/shared/composition/readings-error";
import { useTranslation } from "~/shared/i18n";
import { luxonLocale } from "~/shared/i18n/luxon-locale";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

/**
 * The readings of one experiment that this phone still holds, with their state.
 * They come from the page, which decides by them whether to show this at all: a
 * second read in here could change that answer and take this away again.
 */
export function ExperimentReadings({
  readings,
  experimentName,
}: {
  readings: ExperimentMeasurementsOnPhone;
  experimentName: string;
}) {
  const colors = useThemeColors();
  const { t, i18n } = useTranslation(["experiments", "recentMeasurements"]);
  const {
    measurements,
    isLoading,
    isError,
    retry,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = readings;
  const detail = useMeasurementDetail();
  const saveComment = useSaveMeasurementComment();
  const locale = luxonLocale(i18n.language);

  const listRef = useRef<FlashListRef<MeasurementDaySection | MeasurementItem>>(null);
  const { arriving, listProps } = useReadingArrival(measurements, listRef);
  const rows = useMemo(
    () =>
      groupMeasurementsByDay(measurements, undefined, locale).flatMap<
        MeasurementDaySection | MeasurementItem
      >((section) => [section, ...section.data]),
    [measurements, locale],
  );

  const { open } = detail;
  const renderItem = useCallback(
    ({ item }: { item: MeasurementDaySection | MeasurementItem }) => {
      if ("kind" in item) return <MeasurementsDayHeader section={item} />;
      const reading = (
        <Reading
          id={item.id}
          timestamp={item.timestamp}
          experimentName={item.experimentName}
          protocolName={item.protocolName}
          questions={item.questions}
          hasComment={item.hasComment}
          status={item.status}
          failureReason={item.failureReason}
          inExperiment
          onPress={() => void open("questions", item)}
        />
      );
      return arriving.includes(item.id) ? <ReadingArrival>{reading}</ReadingArrival> : reading;
    },
    [open, arriving],
  );

  return (
    <>
      <FlashList
        ref={listRef}
        {...listProps}
        contentContainerStyle={{ flexGrow: 1 }}
        ListFooterComponentStyle={{ flexGrow: 1 }}
        data={rows}
        ListHeaderComponent={
          <Text
            className="text-foreground px-[22px] pb-2 pt-5 text-2xl font-semibold"
            accessibilityRole="header"
          >
            {experimentName}
          </Text>
        }
        keyExtractor={(item) => item.key}
        getItemType={(item) => ("kind" in item ? "day" : "reading")}
        renderItem={renderItem}
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
        }}
        ListEmptyComponent={
          isError ? null : (
            <View className="items-center px-[22px] py-10">
              {isLoading ? (
                <ActivityIndicator color={colors.mutedForeground} />
              ) : (
                <Text className="text-foreground text-center text-base">
                  {t("experiments:readings.empty")}
                </Text>
              )}
            </View>
          )
        }
        ListFooterComponent={
          isError ? (
            <ReadingsError onRetry={retry} />
          ) : hasNextPage || isLoading ? null : (
            <>
              <Text className="text-muted-foreground mt-4 px-[22px] text-sm">
                {t("experiments:readings.footnote")}
              </Text>
              <View style={{ marginTop: "auto" }}>
                <BarleyEdge />
              </View>
            </>
          )
        }
      />
      <MeasurementsModals state={detail.state} onClose={detail.close} onSaveComment={saveComment} />
    </>
  );
}
