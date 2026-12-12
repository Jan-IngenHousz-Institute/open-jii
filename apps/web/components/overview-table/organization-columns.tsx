import { organizationTypeLabelKey } from "@/components/organizations/organization-labels";
import type { OrganizationListItem } from "@/hooks/organization/useOrganizationsList/useOrganizationsList";
import { FolderOpen, Users } from "lucide-react";

import type { OrganizationSort } from "@repo/api/domains/organization/organization.schema";
import { cn } from "@repo/ui/lib/utils";

import type { OverviewTableColumn } from "./overview-table";
import { overviewTableText } from "./overview-table";
import { resourceNameColumn } from "./resource-columns";

/** Build localized directory columns, leaving the type cell empty for untyped organizations. */
export function getOrganizationColumns(
  t: (key: string, options?: Record<string, unknown>) => string,
): OverviewTableColumn<OrganizationListItem, OrganizationSort[number]["field"]>[] {
  return [
    resourceNameColumn(t("organizations.fields.name")),
    {
      header: t("organizations.fields.type"),
      sortId: "type",
      className: "hidden w-48 md:table-cell",
      cell: (organization) =>
        organization.type && (
          <span className={cn("text-[13px]", overviewTableText.muted)}>
            {t(organizationTypeLabelKey(organization.type))}
          </span>
        ),
    },
    {
      header: t("organizations.tabs.members"),
      sortId: "members",
      className: "hidden w-44 sm:table-cell",
      cell: (organization) => (
        <span
          className={cn("inline-flex items-center gap-1.5 text-[13px]", overviewTableText.muted)}
        >
          <Users className="size-3.5 shrink-0" aria-hidden />
          {t("organizations.memberCount", { count: organization.memberCount })}
        </span>
      ),
    },
    {
      header: t("organizations.resources.title"),
      sortId: "resources",
      className: "hidden w-56 lg:table-cell",
      cell: (organization) => {
        const label = organization.isMember
          ? t("organizations.resourceCount", { count: organization.resourceCount })
          : t("organizations.visibleResourceCount", { count: organization.resourceCount });

        return (
          <span
            title={label}
            className={cn("flex min-w-0 items-center gap-1.5 text-[13px]", overviewTableText.muted)}
          >
            <FolderOpen className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
          </span>
        );
      },
    },
  ];
}
