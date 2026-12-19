"use client";

import { ListFilterBar } from "@/components/list-filter-bar";
import { useDepartureRouter } from "@/components/navigation/list-departure/list-departure";
import { OverviewTable } from "@/components/overview-table/overview-table";
import { ResetSortingButton } from "@/components/overview-table/reset-sorting-button";
import { resourceListFilter } from "@/components/resource-list/resource-list-filter";
import { useCreateRequest } from "@/components/shortcuts/create-request";
import { useAllCalibrationDefinitions } from "@/hooks/iot/useAllCalibrationDefinitions/useAllCalibrationDefinitions";
import { useCalibrationDefinitionListState } from "@/hooks/iot/useCalibrationDefinitionListState/useCalibrationDefinitionListState";
import { useCreateCalibrationDefinition } from "@/hooks/iot/useCreateCalibrationDefinition/useCreateCalibrationDefinition";
import { useLocale } from "@/hooks/useLocale";
import { Cpu, Eye } from "lucide-react";
import { useCallback } from "react";
import { getSensorFamilyLabel } from "~/util/sensor-family";

import type { Visibility } from "@repo/api/domains/visibility/visibility.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { SearchInput } from "@repo/ui/components/search-input";

import { getCalibrationDefinitionColumns } from "./calibration-definition-columns";
import { filterAndSortCalibrationDefinitions } from "./filter-and-sort-calibration-definitions";
import { starterDefinition, untitledCalibrationName } from "./starter-definition";

export function ListCalibrationDefinitions() {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const router = useDepartureRouter();
  const list = useCalibrationDefinitionListState();
  const visibilityLabel = (value: Visibility) =>
    t(`resourceVisibility.${value}Status`, { ns: "common" });

  const definitions = useAllCalibrationDefinitions();
  const { mutate: create, isPending: isCreating } = useCreateCalibrationDefinition({
    onSuccess: (definition) => {
      router.push(`/${locale}/platform/calibrations/${definition.id}`);
    },
  });

  // Named and given a family on its own page like everything else, so creating one is a
  // single click rather than a form standing between the author and the thing.
  const createDefinition = useCallback(() => {
    if (isCreating) return;
    const taken = (definitions.data ?? []).map((definition) => definition.name);
    create({
      ...starterDefinition("minipar"),
      name: untitledCalibrationName(taken),
      visibility: "private",
    });
  }, [create, definitions.data, isCreating]);

  // The create action sits in the page header, as on every library page, and reaches
  // this list as a create request.
  useCreateRequest("calibrations", createDefinition);

  const visible =
    definitions.data &&
    filterAndSortCalibrationDefinitions(definitions.data, {
      filters: list.filters,
      search: list.search,
      sort: list.sort,
      familyLabel: getSensorFamilyLabel,
      visibilityLabel,
      locale,
    });
  const hasSearch = list.search.trim() !== "";
  const filters = [
    resourceListFilter(list, "family", {
      label: t("iot.calibration.library.columns.family"),
      icon: Cpu,
      optionLabel: getSensorFamilyLabel,
    }),
    resourceListFilter(list, "visibility", {
      label: t("iot.calibration.library.columns.visibility"),
      icon: Eye,
      optionLabel: visibilityLabel,
    }),
  ];

  return (
    <div className="space-y-4" data-shortcut-list="">
      <ListFilterBar
        search={
          <SearchInput
            value={list.search}
            onChange={list.setSearch}
            placeholder={t("iot.calibration.library.searchPlaceholder")}
            clearLabel={t("iot.calibration.library.clearSearch")}
          />
        }
        filters={filters}
        onClearFilters={list.clearFilters}
        actions={
          <ResetSortingButton active={list.sort.length > 0} onReset={() => list.setSort([])} />
        }
      />

      <OverviewTable
        columns={getCalibrationDefinitionColumns(t, locale)}
        sorting={{ sort: list.sort, onToggle: list.toggleSort }}
        items={visible}
        isLoading={definitions.isLoading}
        error={definitions.error}
        onRetry={() => void definitions.refetch()}
        errorMessage={t("iot.calibration.loadError")}
        retryLabel={t("iot.calibration.library.retry")}
        getRowKey={(definition) => definition.id}
        getRowHref={(definition) => `/${locale}/platform/calibrations/${definition.id}`}
        emptyAction={
          list.hasActiveFilters && (
            <Button variant="outline" size="sm" onClick={list.clearFilters}>
              {t("common.clearFilters", { ns: "common" })}
            </Button>
          )
        }
        emptyMessage={t(
          list.hasActiveFilters
            ? "iot.calibration.library.noFilterMatches"
            : hasSearch
              ? "iot.calibration.library.noMatches"
              : "iot.calibration.library.empty",
        )}
      />
    </div>
  );
}
