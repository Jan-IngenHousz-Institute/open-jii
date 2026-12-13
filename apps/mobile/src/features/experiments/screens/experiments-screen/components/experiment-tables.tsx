import React from "react";
import { View, Text, ScrollView } from "react-native";
import { ParsedTableData } from "~/features/experiments/utils/parse-experiment-data";
import { useTranslation } from "~/shared/i18n";

import { DataTable } from "./data-table";

interface ExperimentTablesProps {
  tables: ParsedTableData[];
  isLoading: boolean;
}

export function ExperimentTables({ tables, isLoading }: ExperimentTablesProps) {
  const { t } = useTranslation(["common", "experiments"]);

  if (isLoading) {
    return (
      <View className="flex-1 items-center justify-center">
        <Text className="text-base text-inactive">{t("experiments:tables.loading")}</Text>
      </View>
    );
  }

  if (tables.length === 0) {
    return (
      <View className="flex-1 items-center justify-center">
        <Text className="text-center text-base text-inactive">{t("experiments:tables.empty")}</Text>
      </View>
    );
  }

  return (
    <ScrollView className="flex-1" showsVerticalScrollIndicator={false}>
      <Text className="mb-4 text-xl font-bold text-on-surface">
        {t("experiments:tables.heading", { count: tables.length })}
      </Text>

      {tables.map((table) => (
        <DataTable key={table.name} table={table} />
      ))}
    </ScrollView>
  );
}
