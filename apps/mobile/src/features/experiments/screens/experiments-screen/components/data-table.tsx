import React, { useState } from "react";
import { View, ScrollView, TouchableOpacity } from "react-native";
import {
  ParsedTableData,
  formatCellValue,
  getTableSummary,
} from "~/features/experiments/utils/parse-experiment-data";
import { useTranslation } from "~/shared/i18n";
import { cn } from "~/shared/ui/cn";
import { Text } from "~/shared/ui/text";

import { TableDetailModal } from "./table-detail-modal";

interface DataTableProps {
  table: ParsedTableData;
}

export function DataTable({ table }: DataTableProps) {
  const { t } = useTranslation(["common", "experiments"]);
  const [modalVisible, setModalVisible] = useState(false);

  function renderCell(value: any, column: ParsedTableData["columns"][0]) {
    const formattedValue = formatCellValue(value, column.isArray, column.isObject);

    return (
      <Text className="text-foreground text-[11px]" numberOfLines={1} ellipsizeMode="tail">
        {formattedValue}
      </Text>
    );
  }

  return (
    <>
      <TouchableOpacity
        className="bg-muted mb-4 rounded-lg p-4"
        onPress={() => setModalVisible(true)}
        activeOpacity={0.7}
      >
        <View className="mb-3">
          <Text className="text-foreground mb-1 text-lg font-semibold">{table.displayName}</Text>
          <Text className="text-muted-foreground text-sm">{getTableSummary(table)}</Text>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View className="min-w-full">
            <View className="border-border flex-row border-b py-1.5">
              {table.columns.map((column) => (
                <View key={column.name} className={cn("min-w-[100px] max-w-[200px] flex-1 px-1.5")}>
                  <Text className="text-foreground text-xs font-semibold">
                    {column.displayName}
                  </Text>
                  {column.isArray && (
                    <Text className="text-primary mt-px text-[8px] font-semibold">
                      {t("experiments:dataTable.arrayBadge")}
                    </Text>
                  )}
                  {column.isObject && (
                    <Text className="text-primary mt-px text-[8px] font-semibold">
                      {t("experiments:dataTable.objectBadge")}
                    </Text>
                  )}
                </View>
              ))}
            </View>

            {table.rows.map((row, rowIndex) => (
              <View key={rowIndex} className={cn("border-border flex-row border-b-[0.5px] py-1")}>
                {table.columns.map((column) => (
                  <View
                    key={column.name}
                    className={cn("min-w-[100px] max-w-[200px] flex-1 px-1.5")}
                  >
                    {renderCell(row[column.name], column)}
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      </TouchableOpacity>

      <TableDetailModal
        visible={modalVisible}
        table={table}
        onClose={() => setModalVisible(false)}
      />
    </>
  );
}
