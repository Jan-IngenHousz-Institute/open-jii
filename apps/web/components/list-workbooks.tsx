"use client";

import { useLocale } from "@/hooks/useLocale";
import { Eye } from "lucide-react";
import { getWorkbookColumns } from "~/components/overview-table/workbook-columns";
import { ResourceList } from "~/components/resource-list/resource-list";
import { resourceListFilter } from "~/components/resource-list/resource-list-filter";
import { useWorkbooks } from "~/hooks/workbook/useWorkbooks/useWorkbooks";

import { useTranslation } from "@repo/i18n";

export function ListWorkbooks() {
  const list = useWorkbooks();
  const { t } = useTranslation(["workbook", "common"]);
  const locale = useLocale();

  return (
    <ResourceList
      list={list}
      filters={[
        resourceListFilter(list, "visibility", {
          label: t("workbooks.visibility"),
          icon: Eye,
          optionLabel: (value) => t(`workbooks.${value}`),
        }),
      ]}
      searchInput={{
        placeholder: t("workbooks.searchPlaceholder"),
        clearLabel: t("workbooks.clearSearch"),
        loadingLabel: t("common.loading"),
      }}
      columns={getWorkbookColumns(t, locale)}
      getRowKey={(workbook) => workbook.id}
      getRowHref={(workbook) => `/${locale}/platform/workbooks/${workbook.id}`}
      errorMessage={t("workbooks.errorLoading")}
      emptyMessages={{
        filtered: t("workbooks.noFilterMatches"),
        searched: t("workbooks.noMatches"),
        empty: t("workbooks.noWorkbooks"),
      }}
      emptyHelpPath="/guide/experiments/workbooks"
    />
  );
}
