import { FlashList } from "@shopify/flash-list";
import type { FlashListRef } from "@shopify/flash-list";
import { useIsFocused, useNavigation, useScrollToTop } from "expo-router";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { BarleyEdge } from "~/features/recent-measurements/components/barley-edge";
import { MeasurementsDayHeader } from "~/features/recent-measurements/components/measurements-day-header";
import { MeasurementsGroupHeader } from "~/features/recent-measurements/components/measurements-group-header";
import { MeasurementsHeaderActions } from "~/features/recent-measurements/components/measurements-header-actions";
import { MeasurementsListEmpty } from "~/features/recent-measurements/components/measurements-list-empty";
import { MeasurementsModals } from "~/features/recent-measurements/components/measurements-modals";
import { MeasurementsRow } from "~/features/recent-measurements/components/measurements-row";
import { MeasurementsRunRow } from "~/features/recent-measurements/components/measurements-run-row";
import { MeasurementsToolbar } from "~/features/recent-measurements/components/measurements-toolbar";
import {
  ReadingArrival,
  useReadingArrival,
} from "~/features/recent-measurements/components/reading-arrival";
import { RefreshWhenDrained } from "~/features/recent-measurements/components/refresh-when-drained";
import type {
  MeasurementFilter,
  MeasurementItem,
} from "~/features/recent-measurements/hooks/use-all-measurements";
import { useMeasurementDetail } from "~/features/recent-measurements/hooks/use-measurement-detail";
import { useRecentMeasurementsActions } from "~/features/recent-measurements/hooks/use-recent-measurements-actions";
import type { MeasurementDaySection } from "~/features/recent-measurements/utils/group-measurements-by-day";
import { groupMeasurementsByDay } from "~/features/recent-measurements/utils/group-measurements-by-day";
import type { MeasurementRunEntry } from "~/features/recent-measurements/utils/group-measurements-by-run";
import { groupMeasurementsByRun } from "~/features/recent-measurements/utils/group-measurements-by-run";
import { groupMeasurementsByStatus } from "~/features/recent-measurements/utils/group-measurements-by-status";
import { ReadingsError } from "~/shared/composition/readings-error";
import type { MeasurementStatus } from "~/shared/db/measurement-status";
import { useTranslation } from "~/shared/i18n";
import { luxonLocale } from "~/shared/i18n/luxon-locale";
import { createLogger } from "~/shared/observability/logger";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

const log = createLogger("recent-measurements");

type ListRow =
  | { kind: "group"; key: string; status: MeasurementStatus }
  | { kind: "header"; key: string; section: MeasurementDaySection }
  | { kind: "row"; key: string; item: MeasurementItem }
  | { kind: "run"; key: string; entry: MeasurementRunEntry; expanded: boolean }
  | { kind: "child"; key: string; item: MeasurementItem };

const FLASHLIST_CONTENT_STYLE = { paddingTop: 4, flexGrow: 1 };

export function RecentMeasurementsScreen() {
  const colors = useThemeColors();
  const navigation = useNavigation();
  const { i18n } = useTranslation(["common", "recentMeasurements"]);
  const [filter, setFilter] = useState<MeasurementFilter>("all");
  const { state: modal, open: openModal, close: closeModal } = useMeasurementDetail();
  const isFocused = useIsFocused();
  const listRef = useRef<FlashListRef<ListRow>>(null);
  useScrollToTop(listRef);
  const [peekToken, setPeekToken] = useState(0);

  const {
    measurements,
    isLoading,
    isError,
    retry,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    confirmSync,
    confirmDelete,
    confirmSyncAll,
    confirmDeleteAllSynced,
    confirmSyncRun,
    confirmDeleteRun,
    saveComment,
  } = useRecentMeasurementsActions(filter);

  const { arriving, motion, listProps } = useReadingArrival(measurements, listRef);

  // Which workbook runs are open. Collapsed is the default: the point of the
  // run row is to keep one attempt to one list entry.
  const [expandedRuns, setExpandedRuns] = useState<Record<string, boolean>>({});
  const toggleRun = useCallback((runKey: string) => {
    setExpandedRuns((prev) => ({ ...prev, [runKey]: !prev[runKey] }));
  }, []);

  // Expansion is per-filter-view: switching tabs resets it instead of letting
  // keys accumulate across deletes and day rollovers for the whole session.
  useEffect(() => setExpandedRuns({}), [filter]);

  // [perf] Defer the first heavy list commit (50 gesture-handler + reanimated
  // swipeables cost ~200 ms on the JS thread paho acks PUBACKs on) until the
  // tab transition settles, then stay mounted so return visits are instant.
  // See OJD-1470.
  const [listReady, setListReady] = useState(false);
  useEffect(() => {
    const idle = requestIdleCallback(() => setListReady(true));
    // Fallback so a never-cleared interaction handle can't strand the list
    // behind the spinner; 500 ms still clears most tab transitions first.
    const fallback = setTimeout(() => setListReady(true), 500);
    return () => {
      cancelIdleCallback(idle);
      clearTimeout(fallback);
    };
  }, []);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <MeasurementsHeaderActions
          onSyncAll={confirmSyncAll}
          onDeleteAllSynced={confirmDeleteAllSynced}
        />
      ),
    });
  }, [navigation, confirmSyncAll, confirmDeleteAllSynced]);

  const handleEndReached = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) {
      void fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  const locale = luxonLocale(i18n.language);

  // Groups + day sections + run entries, keyed on the measurements alone:
  // expanding a run must not re-run the day bucketing (Luxon, per-item) that
  // OJD-1470 keeps off the interaction path.
  const groups = useMemo(
    () =>
      groupMeasurementsByStatus(measurements).map(({ status, items }) => ({
        status,
        // What still has to leave the phone is one short list. Only uploaded
        // readings are split by day.
        sections:
          status === "successful"
            ? // Runs collapse within a day, so a run that straddles midnight still
              // lands under both day headers rather than jumping out of one. The
              // day scopes the run key, keeping those two rows independent.
              groupMeasurementsByDay(items, undefined, locale).map((day) => ({
                day,
                entries: groupMeasurementsByRun(day.data, day.key),
              }))
            : [{ day: null, entries: groupMeasurementsByRun(items, status) }],
      })),
    [measurements, locale],
  );

  const data = useMemo<ListRow[]>(() => {
    const t0 = Date.now();
    const out: ListRow[] = [];
    for (const { status, sections } of groups) {
      out.push({ kind: "group", key: `g:${status}`, status });
      for (const { day, entries } of sections) {
        if (day) out.push({ kind: "header", key: `h:${day.key}`, section: day });
        for (const entry of entries) {
          if (!entry.runId) {
            out.push({ kind: "row", key: entry.key, item: entry.items[0] });
            continue;
          }
          const expanded = !!expandedRuns[entry.key];
          out.push({ kind: "run", key: entry.key, entry, expanded });
          if (!expanded) continue;
          for (const item of entry.items) {
            out.push({ kind: "child", key: item.key, item });
          }
        }
      }
    }
    const build_ms = Date.now() - t0;
    if (build_ms > 12) {
      log.info("build-rows-slow", {
        build_ms,
        measurements: measurements.length,
        rows: out.length,
      });
    }
    return out;
  }, [groups, expandedRuns, measurements.length]);

  const firstRowKey = useMemo(
    () => data.find((r) => r.kind === "row" || r.kind === "run")?.key,
    [data],
  );

  // Peek the most-recent row once per focus gain (when the deferred list is
  // ready) so the swipe action stays discoverable. Data churn while focused —
  // syncs settling, filter changes — must NOT re-fire the nudge.
  const wasFocused = useRef(false);
  const peekedThisFocus = useRef(false);
  useEffect(() => {
    if (isFocused && !wasFocused.current) peekedThisFocus.current = false;
    wasFocused.current = isFocused;
    if (motion === "full" && isFocused && listReady && firstRowKey && !peekedThisFocus.current) {
      peekedThisFocus.current = true;
      setPeekToken((t) => t + 1);
    }
  }, [isFocused, listReady, firstRowKey, motion]);

  const itemsById = useMemo(() => {
    const map = new Map<string, MeasurementItem>();
    for (const item of measurements) map.set(item.key, item);
    return map;
  }, [measurements]);

  // Run rows hand back their `run:<dayKey>:<id>` key; the actions take the
  // entry's run id (and experiment name for the confirmation copy) and resolve
  // the full membership from storage — the rendered slice is not authoritative.
  const runsByKey = useMemo(() => {
    const map = new Map<string, MeasurementRunEntry>();
    for (const row of data) {
      if (row.kind === "run") map.set(row.key, row.entry);
    }
    return map;
  }, [data]);

  // Read through a ref so the run callbacks keep a stable identity: they feed
  // renderItem, and a new identity re-renders every visible row on each toggle.
  const runsByKeyRef = useRef(runsByKey);
  runsByKeyRef.current = runsByKey;

  const onRowPress = useCallback(
    (id: string) => {
      const item = itemsById.get(id);
      if (item) void openModal("questions", item);
    },
    [itemsById, openModal],
  );
  const onRowComment = useCallback(
    (id: string) => {
      const item = itemsById.get(id);
      if (item) void openModal("comment", item);
    },
    [itemsById, openModal],
  );
  const onRowDelete = useCallback(
    (id: string) => {
      const item = itemsById.get(id);
      if (item) confirmDelete(item);
    },
    [itemsById, confirmDelete],
  );
  const onRowSync = useCallback(
    (id: string) => {
      const item = itemsById.get(id);
      if (item) confirmSync(item);
    },
    [itemsById, confirmSync],
  );
  const onRunDelete = useCallback(
    (runKey: string) => {
      const entry = runsByKeyRef.current.get(runKey);
      if (!entry?.runId) return;
      const { experimentName, status } = entry.items[0];
      void confirmDeleteRun(entry.runId, experimentName, status);
    },
    [confirmDeleteRun],
  );
  const onRunSync = useCallback(
    (runKey: string) => {
      const entry = runsByKeyRef.current.get(runKey);
      if (entry?.runId) void confirmSyncRun(entry.runId, entry.items[0].experimentName);
    },
    [confirmSyncRun],
  );

  const renderItem = useCallback(
    ({ item: row }: { item: ListRow }) => {
      if (row.kind === "group") {
        return <MeasurementsGroupHeader status={row.status} />;
      }
      if (row.kind === "header") {
        return <MeasurementsDayHeader section={row.section} />;
      }
      if (row.kind === "run") {
        const run = (
          <MeasurementsRunRow
            entry={row.entry}
            expanded={row.expanded}
            onToggle={toggleRun}
            onSync={onRunSync}
            onDelete={onRunDelete}
            peekToken={row.key === firstRowKey ? peekToken : 0}
          />
        );
        return arriving.length && row.entry.items.some((item) => arriving.includes(item.id)) ? (
          <ReadingArrival>{run}</ReadingArrival>
        ) : (
          run
        );
      }
      const reading = (
        <MeasurementsRow
          item={row.item}
          onPress={onRowPress}
          onComment={onRowComment}
          onDelete={onRowDelete}
          onSync={onRowSync}
          peekToken={row.key === firstRowKey ? peekToken : 0}
          indented={row.kind === "child"}
        />
      );
      return arriving.includes(row.item.id) ? <ReadingArrival>{reading}</ReadingArrival> : reading;
    },
    [
      arriving,
      onRowPress,
      onRowComment,
      onRowDelete,
      onRowSync,
      onRunSync,
      onRunDelete,
      toggleRun,
      peekToken,
      firstRowKey,
    ],
  );

  const keyExtractor = useCallback((row: ListRow) => row.key, []);
  const getItemType = useCallback((row: ListRow) => row.kind, []);

  const listEmpty = useMemo(
    () => (
      <MeasurementsListEmpty
        filter={filter}
        isLoading={isLoading}
        isError={isError}
        onRetry={retry}
      />
    ),
    [filter, isLoading, isError, retry],
  );
  const listFooter = useMemo(() => {
    if (isError && measurements.length > 0) return <ReadingsError onRetry={retry} />;
    return hasNextPage || isLoading || isError ? null : <BarleyEdge />;
  }, [isError, isLoading, hasNextPage, measurements.length, retry]);

  return (
    <View className="bg-background flex-1">
      <RefreshWhenDrained />
      <MeasurementsToolbar filter={filter} onFilterChange={setFilter} />

      {listReady ? (
        <FlashList
          ref={listRef}
          {...listProps}
          data={data}
          keyExtractor={keyExtractor}
          getItemType={getItemType}
          renderItem={renderItem}
          contentContainerStyle={FLASHLIST_CONTENT_STYLE}
          ListEmptyComponent={listEmpty}
          ListFooterComponentStyle={{ marginTop: "auto" }}
          ListFooterComponent={listFooter}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.5}
          drawDistance={150}
        />
      ) : (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.mutedForeground} />
        </View>
      )}

      <MeasurementsModals state={modal} onClose={closeModal} onSaveComment={saveComment} />
    </View>
  );
}
