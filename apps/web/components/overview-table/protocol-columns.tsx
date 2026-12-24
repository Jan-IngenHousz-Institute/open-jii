import { CompatibleMacrosCell } from "@/components/overview-table/protocol-macros-cell";
import { StatusBadge } from "@/components/shared/status-badge";
import { getSensorFamilyBadgeTone, getSensorFamilyLabel } from "@/util/sensor-family";

import type { ProtocolListItem } from "@repo/api/domains/protocol/protocol.schema";
import type { ProtocolSort } from "@repo/api/domains/protocol/protocol.schema";

import type { OverviewTableColumn } from "./overview-table";
import { resourceNameColumn, activityColumn, updatedColumn } from "./resource-columns";

export function getProtocolColumns(
  t: (key: string) => string,
  locale: string,
): OverviewTableColumn<ProtocolListItem, ProtocolSort[number]["field"]>[] {
  return [
    resourceNameColumn(t("protocols.columns.name"), { preferredLabel: t("common.preferred") }),
    {
      header: t("protocols.columns.family"),
      sortId: "family",
      className: "hidden w-36 sm:table-cell",
      cell: (protocol) => (
        <StatusBadge tone={getSensorFamilyBadgeTone(protocol.family)}>
          {getSensorFamilyLabel(protocol.family)}
        </StatusBadge>
      ),
    },
    {
      header: t("protocols.columns.macros"),
      sortId: "macros",
      className: "hidden w-56 xl:table-cell beside-assistant:@max-4xl:hidden",
      cell: (protocol) => (
        <CompatibleMacrosCell
          protocolId={protocol.id}
          compatibleMacroCount={protocol.compatibleMacroCount}
        />
      ),
    },
    activityColumn(t("protocols.columns.activity"), "protocol"),
    updatedColumn(t("protocols.columns.updated"), locale),
  ];
}
