"use client";

import { getOrganizationColumns } from "@/components/overview-table/organization-columns";
import { overviewProps } from "@/components/resource-list/overview-props";
import { ResourceList } from "@/components/resource-list/resource-list";
import { resourceListFilter } from "@/components/resource-list/resource-list-filter";
import { useOrganizationsList } from "@/hooks/organization/useOrganizationsList/useOrganizationsList";
import { useLocale } from "@/hooks/useLocale";
import { Building2 } from "lucide-react";

import { useTranslation } from "@repo/i18n";

import { organizationTypeLabelKey } from "./organization-labels";

/**
 * Organization directory table with URL-backed search, type filters, sorting,
 * and client-side pagination.
 */
export function ListOrganizations() {
  const list = useOrganizationsList();
  const { t } = useTranslation();
  const locale = useLocale();

  return (
    <ResourceList
      list={list}
      filters={[
        resourceListFilter(list, "type", {
          label: t("organizations.fields.type"),
          icon: Building2,
          optionLabel: (value) => t(organizationTypeLabelKey(value)),
        }),
      ]}
      {...overviewProps("organizations", locale, t, {
        empty: t("organizations.directory.emptyTitle"),
        clearLabel: t("common.clear"),
        searchLabel: t("organizations.searchLabel"),
        errorMessage: t("organizations.directory.loadFailed"),
      })}
      columns={getOrganizationColumns(t)}
    />
  );
}
