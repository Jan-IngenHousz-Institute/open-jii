import { ExperimentStatusIndicator } from "@/components/experiment/experiment-status-indicator";
import { ownName, personName } from "@/components/people/person-name";
import { UserAvatar } from "@/components/user-avatar";
import { Users } from "lucide-react";

import type { ExperimentListItem } from "@repo/api/domains/experiment/experiment.schema";
import type { ExperimentSort } from "@repo/api/domains/experiment/experiment.schema";
import { cn } from "@repo/ui/lib/utils";

import type { OverviewTableColumn } from "./overview-table";
import { overviewTableText } from "./overview-table";
import { resourceNameColumn, activityColumn, updatedColumn } from "./resource-columns";

export function getExperimentColumns(
  t: (key: string) => string,
  locale: string,
): OverviewTableColumn<ExperimentListItem, ExperimentSort[number]["field"]>[] {
  return [
    resourceNameColumn(t("columns.name")),
    {
      header: t("columns.status"),
      sortId: "status",
      className: "hidden w-28 sm:table-cell",
      cell: (experiment) => (
        <ExperimentStatusIndicator
          status={experiment.status}
          className={cn("text-[13px]", overviewTableText.muted)}
        />
      ),
    },
    {
      header: t("columns.owner"),
      sortId: "owner",
      className: "hidden w-48 lg:table-cell beside-assistant:@max-4xl:hidden",
      cell: (experiment) => {
        const owner = {
          firstName: experiment.ownerFirstName,
          lastName: experiment.ownerLastName,
        };
        const name = personName(owner, t);
        return (
          <span className="flex items-center gap-2">
            <UserAvatar name={ownName(owner) ?? ""} className="size-6 text-[10px]" />
            <span
              title={name}
              className={cn("min-w-0 truncate text-[13px]", overviewTableText.muted)}
            >
              {name}
            </span>
          </span>
        );
      },
    },
    {
      header: t("columns.organization"),
      sortId: "organization",
      className: "hidden w-44 xl:table-cell beside-assistant:@max-4xl:hidden",
      cell: (experiment) => (
        <span
          title={experiment.organizationName ?? undefined}
          className={cn("block truncate text-[13px]", overviewTableText.muted)}
        >
          {experiment.organizationName ?? "\u2014"}
        </span>
      ),
    },
    {
      header: t("columns.members"),
      sortId: "members",
      className: "hidden w-24 lg:table-cell",
      cell: (experiment) =>
        experiment.membersCount != null && experiment.membersCount > 0 ? (
          <span
            className={cn(
              "inline-flex items-center gap-1 text-[13px] tabular-nums",
              overviewTableText.muted,
            )}
          >
            <Users className="size-3.5" aria-hidden />
            {experiment.membersCount}
          </span>
        ) : (
          <span className={cn("text-[13px]", overviewTableText.muted)}>{"\u2014"}</span>
        ),
    },
    activityColumn(t("columns.activity"), "experiment"),
    updatedColumn(t("columns.updated"), locale, "w-32"),
  ];
}
