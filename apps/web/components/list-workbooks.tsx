"use client";

import { overviewProps } from "@/components/resource-list/overview-props";
import { useLocale } from "@/hooks/useLocale";
import { getWorkbookColumns } from "~/components/overview-table/workbook-columns";
import { ResourceList } from "~/components/resource-list/resource-list";
import { visibilityFilter } from "~/components/resource-list/resource-list-filter";
import { useWorkbooks } from "~/hooks/workbook/useWorkbooks/useWorkbooks";

import { useTranslation } from "@repo/i18n";

export function ListWorkbooks() {
  const list = useWorkbooks();
  const { t } = useTranslation(["workbook", "common"]);
  const locale = useLocale();

  return (
    <ResourceList
      list={list}
      filters={[visibilityFilter(list, "workbooks", t)]}
      {...overviewProps("workbooks", locale, t, { empty: t("workbooks.noWorkbooks") })}
      columns={getWorkbookColumns(t, locale)}
      emptyHelpPath="/guide/experiments/workbooks"
    />
  );
}
