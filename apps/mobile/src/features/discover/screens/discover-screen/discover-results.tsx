import type { UseInfiniteQueryResult, UseQueryResult } from "@tanstack/react-query";
import React, { useLayoutEffect } from "react";
import type { ListRenderItem } from "react-native";
import { ActivityIndicator, FlatList, RefreshControl, View } from "react-native";
import { useTranslation } from "~/shared/i18n";
import { Button } from "~/shared/ui/Button";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";
import { Text } from "~/shared/ui/text";

export interface DiscoverSectionProps {
  search?: string;
  onStatusChange: (status: { count: number; isFetching: boolean }) => void;
}

interface Directory<Row> {
  rows: Row[];
  count: number;
}

interface DiscoverResultsProps<Row> extends DiscoverSectionProps {
  namespace: "discover" | "organizations";
  query: UseQueryResult<Directory<Row>> | UseInfiniteQueryResult<Directory<Row>>;
  header?: React.ReactElement;
  renderItem: ListRenderItem<Row>;
}

export function DiscoverResults<Row extends { id: string }>({
  search,
  onStatusChange,
  namespace,
  query,
  header,
  renderItem,
}: DiscoverResultsProps<Row>) {
  const { primary } = useThemeColors();
  const { t } = useTranslation([namespace, "common"]);
  const { data, isFetching, isLoading, isPaused, error, refetch } = query;
  const count = data?.count ?? 0;
  useLayoutEffect(() => {
    onStatusChange({ count, isFetching });
  }, [count, isFetching, onStatusChange]);

  // A cold offline query can pause with neither data nor an error.
  if (isLoading || !data || (error && !data.rows.length)) {
    return (
      <View className="flex-1">
        {header && <View className="px-4">{header}</View>}
        {isLoading ? (
          <View className="items-center py-10">
            <ActivityIndicator size="large" color={primary} />
            <Text className="text-muted-foreground mt-3 text-center">{t("loading")}</Text>
          </View>
        ) : (
          <View className="items-center gap-3 py-10">
            <Text className="text-destructive text-center">
              {t(isPaused && !error ? "offline" : "loadFailed")}
            </Text>
            <Button title={t("common:retry")} onPress={() => void refetch()} variant="light" />
          </View>
        )}
      </View>
    );
  }

  const paging = "fetchNextPage" in query ? query : undefined;
  return (
    <FlatList
      data={data.rows}
      keyExtractor={(item) => item.id}
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={query.isRefetching}
          onRefresh={() => void refetch()}
          tintColor={primary}
          colors={[primary]}
        />
      }
      ListHeaderComponent={header}
      ListEmptyComponent={
        <View className="items-center py-10">
          <Text className="text-muted-foreground text-center">
            {t(search ? "search.noResults" : "empty")}
          </Text>
        </View>
      }
      ListFooterComponent={
        paging?.isFetchingNextPage ? (
          <View className="py-6">
            <ActivityIndicator size="small" color={primary} />
          </View>
        ) : undefined
      }
      onEndReachedThreshold={0.5}
      onEndReached={
        paging?.hasNextPage && !paging.isFetchingNextPage
          ? () => void paging.fetchNextPage({ cancelRefetch: false })
          : undefined
      }
      renderItem={renderItem}
    />
  );
}
