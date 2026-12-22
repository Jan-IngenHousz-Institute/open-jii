import { router, useScrollToTop } from "expo-router";
import { Search, X } from "lucide-react-native";
import React, { useMemo } from "react";
import { ActivityIndicator, FlatList, RefreshControl, TouchableOpacity, View } from "react-native";
import { useExperiments } from "~/features/experiments/hooks/use-experiments";
import { useRecentExperimentActivity } from "~/features/experiments/hooks/use-recent-experiment-activity";
import { useExperimentsFlowMeta } from "~/features/measurement-flow/hooks/use-experiments-flow-meta";
import { useTranslation } from "~/shared/i18n";
import { Input } from "~/shared/ui/Input";
import { Tag } from "~/shared/ui/Tag";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { SectionHeading } from "~/shared/ui/section-heading";
import { Text } from "~/shared/ui/text";

import { ExperimentCard } from "./experiment-card";

/**
 * The experiments this person is in; a tap opens the experiment's own page.
 * `header` scrolls with the list, so it never squeezes it on a small screen.
 */
export function ExperimentList({ header }: { header?: React.ReactElement }) {
  const colors = useThemeColors();
  const { t } = useTranslation(["measurementFlow", "common"]);
  const { experiments, rows, isLoading, isPaused, error, refetch, isRefetching } = useExperiments();
  const recentActivity = useRecentExperimentActivity();

  const listRef = React.useRef<FlatList>(null);
  useScrollToTop(listRef);
  const [search, setSearch] = React.useState("");
  const { meta: flowMeta, offline } = useExperimentsFlowMeta(rows ?? []);

  // Surface experiments with measurements in the last 7 days first. Array sort
  // is stable, so experiments with no recent activity keep their original order
  // beneath the active ones.
  const sorted = useMemo(
    () =>
      [...experiments].sort(
        (a, b) => (recentActivity[b.label] ?? 0) - (recentActivity[a.label] ?? 0),
      ),
    [experiments, recentActivity],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (e) => e.label.toLowerCase().includes(q) || (e.description ?? "").toLowerCase().includes(q),
    );
  }, [sorted, search]);

  // `experiments.length === 0` is also true while the first fetch is paused
  // offline, so the prompt gates on an actual loaded-empty response instead.
  const hasNoExperiments = rows?.length === 0 && !isPaused && !error;

  const openExperiment = (id: string) =>
    router.push({ pathname: "/discover/[id]", params: { id } });

  const listEmpty = () => {
    if (isLoading) {
      return (
        <View className="items-center py-10">
          <ActivityIndicator size="large" color={colors.primary} />
          <Text className="text-muted-foreground mt-3 text-center">
            {t("experimentSelection.loadingExperiments")}
          </Text>
        </View>
      );
    }
    // Only a hard failure with nothing cached shows the error; offline we
    // keep rendering the persisted list even though the refetch errored.
    if (error && experiments.length === 0) {
      return (
        <View className="items-center py-10">
          <Text className="text-destructive text-center">
            {t("experimentSelection.loadFailed")}
          </Text>
        </View>
      );
    }
    if (hasNoExperiments) {
      return (
        <View className="items-center gap-1 py-10">
          <Text className="text-foreground text-center text-base font-semibold">
            {t("measurementFlow:picker.emptyTitle")}
          </Text>
          <Text className="text-muted-foreground text-center">
            {t("measurementFlow:picker.emptyHint")}
          </Text>
        </View>
      );
    }
    return undefined;
  };

  return (
    <FlatList
      ref={listRef}
      data={filtered}
      keyExtractor={(item) => item.value}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: 22, paddingTop: 8, paddingBottom: 24 }}
      ListHeaderComponent={
        <>
          {header}
          <SectionHeading className="mt-8" title={t("experimentSelection.heroTitle")} />
          <View className="mt-3">
            <Input
              value={search}
              onChangeText={setSearch}
              placeholder={t("experimentSelection.searchPlaceholder")}
              leftIcon={<Search size={18} color={colors.mutedForeground} />}
              rightElement={
                <View className="mr-4 flex-row items-center gap-1.5">
                  {search.length > 0 ? (
                    <TouchableOpacity
                      className="p-1"
                      onPress={() => setSearch("")}
                      hitSlop={10}
                      accessibilityRole="button"
                      accessibilityLabel={t("experimentSelection.clearSearch")}
                    >
                      <X size={18} color={colors.foreground} />
                    </TouchableOpacity>
                  ) : null}
                  <Tag>{`${filtered.length}`}</Tag>
                </View>
              }
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
        </>
      }
      ListEmptyComponent={listEmpty()}
      refreshControl={
        <RefreshControl
          refreshing={isRefetching}
          onRefresh={() => void refetch()}
          tintColor={colors.primary}
          colors={[colors.primary]}
        />
      }
      renderItem={({ item, index }) => {
        const meta = flowMeta[item.value];
        return (
          <ExperimentCard
            id={item.value}
            isLast={index === filtered.length - 1}
            title={item.label}
            description={item.description}
            onPress={openExperiment}
            offline={offline[item.value] ?? "no-workbook"}
            requiresDevice={!!meta?.requiresDevice}
            questionsOnly={!!meta?.questionsOnly}
            nodeCount={meta?.nodeCount ?? 0}
            durationMin={meta?.durationMin ?? 0}
            recentCount={recentActivity[item.label] ?? 0}
          />
        );
      }}
    />
  );
}
