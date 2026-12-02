"use client";

import { DISTINCT_VALUES_MAX_LIMIT } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { useTranslation } from "@repo/i18n";

import { classifyFilter } from "./filter-operators";

interface TooManyValuesMessageProps {
  filter: ExperimentDataFilter;
}

/** Why a filter listing more values than a read takes is not applied; nothing otherwise. */
export function TooManyValuesMessage({ filter }: TooManyValuesMessageProps) {
  const { t } = useTranslation("common");
  const result = classifyFilter(filter);
  const isTooLong = result.status === "invalid" && result.reason === "tooManyValues";
  if (!isTooLong) {
    return null;
  }

  return (
    <p role="alert" className="text-destructive text-xs">
      {t("dataFilters.tooManyValues", { max: DISTINCT_VALUES_MAX_LIMIT })}
    </p>
  );
}
