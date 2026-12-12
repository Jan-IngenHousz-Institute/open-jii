"use client";

import { overviewProps } from "@/components/resource-list/overview-props";
import { Code } from "lucide-react";
import { getMacroColumns } from "~/components/overview-table/macro-columns";
import { ResourceList } from "~/components/resource-list/resource-list";
import {
  resourceListFilter,
  visibilityFilter,
} from "~/components/resource-list/resource-list-filter";
import { useMacros } from "~/hooks/macro/useMacros/useMacros";
import { useLocale } from "~/hooks/useLocale";
import { getMacroLanguageLabel } from "~/util/macro-language";

import { useTranslation } from "@repo/i18n";

export function ListMacros() {
  const list = useMacros();
  const { t } = useTranslation(["macro", "common"]);
  const locale = useLocale();

  return (
    <ResourceList
      list={list}
      filters={[
        resourceListFilter(list, "language", {
          label: t("macros.columns.language"),
          icon: Code,
          optionLabel: getMacroLanguageLabel,
        }),
        visibilityFilter(list, "macros", t),
      ]}
      {...overviewProps("macros", locale, t, {
        empty: t("macros.noMacros"),
        loadingLabel: t("macros.loadingMacros"),
      })}
      columns={getMacroColumns(t, locale)}
    />
  );
}
