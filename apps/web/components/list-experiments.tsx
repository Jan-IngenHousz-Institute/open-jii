"use client";

import { overviewProps } from "@/components/resource-list/overview-props";
import { CircleDashed } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { getExperimentColumns } from "~/components/overview-table/experiment-columns";
import { ResourceList } from "~/components/resource-list/resource-list";
import {
  resourceListFilter,
  visibilityFilter,
} from "~/components/resource-list/resource-list-filter";
import { useExperiments } from "~/hooks/experiment/useExperiments/useExperiments";
import { useLocale } from "~/hooks/useLocale";

import { useTranslation } from "@repo/i18n";

interface ListExperimentsProps {
  archived?: boolean;
}

/**
 * The searchable, sortable experiment list with pagination and URL filters.
 * `archived` shows related archived experiments with a visibility filter only.
 */
export function ListExperiments({ archived = false }: ListExperimentsProps) {
  const list = useExperiments({ archived });
  const { t } = useTranslation(["experiments", "common"]);
  const locale = useLocale();
  // Only links that ask for it take focus; the sidebar and "See all" land here too.
  const focusSearch = useSearchParams().get("focus") === "search";

  const visibility = visibilityFilter(list, "experiments", t);
  const filters = archived
    ? [visibility]
    : [
        resourceListFilter(list, "status", {
          label: t("filters.status"),
          icon: CircleDashed,
          optionLabel: (value) => t(`status.${value}`),
        }),
        visibility,
      ];

  return (
    <ResourceList
      list={list}
      filters={filters}
      {...overviewProps("experiments", locale, t, {
        empty: t("experiments.noExperiments"),
        placeholder: t("experiments.searchExperiments"),
        loadingLabel: t("experiments.loadingExperiments"),
        autoFocus: focusSearch,
        detailSection: archived ? "experiments-archive" : undefined,
        errorMessage: t("experiments.errorLoadingExperiment"),
      })}
      columns={getExperimentColumns(t, locale)}
      emptyHelpPath={archived ? undefined : "/guide/get-started/quick-start"}
    />
  );
}
