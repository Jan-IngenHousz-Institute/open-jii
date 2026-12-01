"use client";

import { useColumnMetadata } from "@/hooks/experiment/useColumnMetadata/useColumnMetadata";
import { useMemo } from "react";

import type {
  ExperimentDataFilter,
  ExperimentDataJoin,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { filterColumnMetadata } from "./filter-column-path";
import { hasNonNumericListValue, isInvalidNumericExclusion } from "./filter-operators";

const EMPTY: ExperimentDataFilter[] = [];

function needsColumnType(filter: ExperimentDataFilter): boolean {
  return filter.operator === "not_in" && hasNonNumericListValue(filter.value);
}

export function useNumericExclusionValidation(
  experimentId: string,
  tableName: string | undefined,
  filters: ExperimentDataFilter[] | undefined,
  join?: ExperimentDataJoin,
) {
  const needsColumns = filters?.some(needsColumnType);
  const { columns, isLoading } = useColumnMetadata(
    experimentId,
    needsColumns ? tableName : undefined,
    join,
  );

  return useMemo(() => {
    if (!needsColumns || !filters) {
      return { applied: filters, invalid: EMPTY };
    }

    const invalid = filters.filter((filter) =>
      isInvalidNumericExclusion(
        filter.operator,
        filter.value,
        filterColumnMetadata(columns, filter.column),
      ),
    );
    const applied =
      isLoading || invalid.length > 0
        ? filters.filter(
            (filter) => !(isLoading ? needsColumnType(filter) : invalid.includes(filter)),
          )
        : filters;
    return { applied, invalid };
  }, [columns, filters, isLoading, needsColumns]);
}
