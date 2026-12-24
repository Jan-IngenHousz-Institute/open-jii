import { CompatibleProtocolsCell } from "@/components/overview-table/macro-protocols-cell";
import { StatusBadge } from "@/components/shared/status-badge";
import { getMacroLanguageBadgeTone, getMacroLanguageLabel } from "@/util/macro-language";

import type { MacroListItem } from "@repo/api/domains/macro/macro.schema";
import type { MacroSort } from "@repo/api/domains/macro/macro.schema";

import type { OverviewTableColumn } from "./overview-table";
import { resourceNameColumn, activityColumn, updatedColumn } from "./resource-columns";

export function getMacroColumns(
  t: (key: string) => string,
  locale: string,
): OverviewTableColumn<MacroListItem, MacroSort[number]["field"]>[] {
  return [
    resourceNameColumn(t("macros.columns.name"), { preferredLabel: t("common.preferred") }),
    {
      header: t("macros.columns.language"),
      sortId: "language",
      className: "hidden w-32 sm:table-cell",
      cell: (macro) => (
        <StatusBadge tone={getMacroLanguageBadgeTone(macro.language)}>
          {getMacroLanguageLabel(macro.language)}
        </StatusBadge>
      ),
    },
    {
      header: t("macros.columns.protocols"),
      sortId: "protocols",
      className: "hidden w-56 xl:table-cell beside-assistant:@max-4xl:hidden",
      cell: (macro) => (
        <CompatibleProtocolsCell
          macroId={macro.id}
          compatibleProtocolCount={macro.compatibleProtocolCount}
        />
      ),
    },
    activityColumn(t("macros.columns.activity"), "macro"),
    updatedColumn(t("macros.columns.updated"), locale),
  ];
}
