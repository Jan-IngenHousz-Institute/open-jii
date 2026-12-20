"use client";

import { ListFilterBar } from "@/components/list-filter-bar";
import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { StatusBadge } from "@/components/shared/status-badge";
import type { ResourceSort } from "@/hooks/organization/useOrganizationResourceListState/useOrganizationResourceListState";
import { useOrganizationResourceListState } from "@/hooks/organization/useOrganizationResourceListState/useOrganizationResourceListState";
import { useLocale } from "@/hooks/useLocale";
import { formatRelativeTime, formatShortDate } from "@/util/date";
import { stripHtml } from "@/util/strip-html";
import { ArrowUpDown, Layers, Lock } from "lucide-react";
import { useMemo, useState } from "react";

import type { OrganizationResource } from "@repo/api/domains/organization/organization.schema";
import type { SharingResourceType } from "@repo/api/domains/sharing/sharing.schema";
import type { TransferableResourceType } from "@repo/api/domains/sharing/transfer-org/sharing-transfer-org.schema";
import { zTransferableResourceType } from "@repo/api/domains/sharing/transfer-org/sharing-transfer-org.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import type { ListFilter } from "@repo/ui/components/list-filter-menu";
import { SearchInput } from "@repo/ui/components/search-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@repo/ui/components/tooltip";

import { filterAndSortResources } from "./organization-resource-filter";
import {
  GROUP_ORDER,
  RESOURCE_SEGMENT,
  RESOURCE_TYPE_COLOR,
  resourceMetaBadge,
} from "./organization-resource-meta";
import { ResourceTransferDialog } from "./resource-transfer-dialog";

/** The sort options, in the order they are offered. */
const SORT_OPTIONS: readonly { value: ResourceSort; labelKey: string }[] = [
  { value: "recent", labelKey: "organizations.resources.sortRecent" },
  { value: "name", labelKey: "organizations.resources.sortName" },
  { value: "type", labelKey: "organizations.resources.sortType" },
];

/**
 * Read off the schema, so a new transferable type stays honest. A device moves from its own
 * page, whose dialog says what a device leaves behind.
 */
const zRowTransferableType = zTransferableResourceType.exclude(["device"]);

function transferableType(type: OrganizationResource["type"]): TransferableResourceType | null {
  const parsed = zRowTransferableType.safeParse(type);
  return parsed.success ? parsed.data : null;
}

/** The resource a transfer is being started for, held by the list rather than by its row. */
interface TransferTarget {
  type: TransferableResourceType;
  id: string;
}

/**
 * Everything the organization owns that the caller can open, as one filtered list. The
 * search, type filter and sort live in the URL, so a reload or a shared link keeps them. The
 * type options and the type sort come off {@link GROUP_ORDER}, so neither can drift from
 * the featured card or the estate bar.
 *
 * `transfer` carries the capability and the organization together, so the affordance
 * cannot be offered without somewhere to move a resource out of. Absent means nobody.
 */
export function OrganizationResourceRows({
  resources,
  transfer,
}: {
  resources: OrganizationResource[];
  transfer?: { organizationId: string };
}) {
  const { t } = useTranslation();

  const list = useOrganizationResourceListState();
  const [target, setTarget] = useState<TransferTarget | null>(null);

  const { query, setQuery, sort, setSort, setFilter, clearFilters, hasActiveFilters } = list;
  const types = list.filters.type;
  const isNarrowed = hasActiveFilters || query.trim() !== "";

  // The read is uncapped, so without this it re-runs over everything on every keystroke.
  const visible = useMemo(
    () => filterAndSortResources(resources, { query, types, sort }),
    [resources, query, types, sort],
  );

  // Options come off GROUP_ORDER rather than the schema, so the menu reads in the same
  // order as the featured card and the estate bar.
  const filters: ListFilter<SharingResourceType>[] = [
    {
      key: "type",
      label: t("organizations.resources.typeFilter"),
      icon: Layers,
      options: GROUP_ORDER.map((value) => ({
        value,
        label: t(`organizations.resources.types.${value}`, { count: 2 }),
      })),
      selected: types,
      onChange: (picked) => setFilter("type", picked),
    },
  ];

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-3" data-shortcut-list="">
        <ListFilterBar
          search={
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder={t("organizations.resources.searchPlaceholder")}
              aria-label={t("organizations.resources.searchLabel")}
            />
          }
          filters={filters}
          onClearFilters={clearFilters}
          actions={
            <Select value={sort} onValueChange={(next) => setSort(next as ResourceSort)}>
              <SelectTrigger
                className="w-auto gap-2"
                aria-label={t("organizations.resources.sortLabel")}
              >
                <ArrowUpDown aria-hidden className="size-4 opacity-60" />
                <span className="text-muted-foreground">
                  {t("organizations.resources.sortPrefix")}
                </span>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />

        {/* Narrowing shortens the page; one screen of room keeps the toolbar where it was. */}
        <div className={isNarrowed ? "min-h-dvh" : undefined}>
          {visible.length === 0 ? (
            <div className="border-border border-t py-10 text-center">
              <p className="text-foreground text-sm font-semibold">
                {t("organizations.resources.noMatchesTitle")}
              </p>
              <p className="text-muted-foreground mx-auto mt-1 max-w-[320px] text-xs leading-relaxed">
                {t("organizations.resources.noMatchesHint")}
              </p>
              {/* A reset that resets nothing is a dead control. */}
              {hasActiveFilters ? (
                <Button variant="outline" size="sm" className="mt-3.5" onClick={clearFilters}>
                  {t("common.clearFilters")}
                </Button>
              ) : null}
            </div>
          ) : (
            <ul
              role="list"
              aria-label={t("organizations.resources.title")}
              className="border-border border-t"
            >
              {visible.map((resource) => (
                <ResourceRow
                  key={`${resource.type}-${resource.id}`}
                  resource={resource}
                  onTransfer={transfer ? setTarget : null}
                />
              ))}
            </ul>
          )}
        </div>

        {/* One dialog, not one per row: it reads the caller's memberships when it opens. */}
        {transfer && target ? (
          <ResourceTransferDialog
            resourceType={target.type}
            resourceId={target.id}
            currentOrganizationId={transfer.organizationId}
            open
            onOpenChange={(next) => {
              if (!next) setTarget(null);
            }}
          />
        ) : null}
      </div>
    </TooltipProvider>
  );
}

function ResourceRow({
  resource,
  onTransfer,
}: {
  resource: OrganizationResource;
  onTransfer: ((target: TransferTarget) => void) | null;
}) {
  const { t } = useTranslation();
  const locale = useLocale();

  const meta = resourceMetaBadge(resource, t);
  // Neither a device nor a device group has a transfer route, so they get no control
  // rather than one that refuses.
  const transferableAs = onTransfer ? transferableType(resource.type) : null;

  return (
    <li className="border-border/60 border-b py-3 last:border-b-0">
      <span className="flex min-w-0 items-center gap-1.5">
        <IntentLink
          href={`/${locale}/platform/${RESOURCE_SEGMENT[resource.type]}/${resource.id}`}
          className="truncate text-sm font-medium hover:underline"
        >
          {resource.name}
        </IntentLink>
        {/* Private only: public is the default, so marking it would be noise. */}
        {resource.visibility === "private" ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className="text-muted-foreground shrink-0"
                aria-label={t("resourceVisibility.privateStatus")}
              >
                <Lock className="h-3 w-3" />
              </span>
            </TooltipTrigger>
            <TooltipContent>{t("organizations.resources.privateTooltip")}</TooltipContent>
          </Tooltip>
        ) : null}

        {onTransfer && transferableAs ? (
          <Button
            variant="link"
            className="ml-auto h-auto shrink-0 p-0"
            // Named for its row: every one of these reads "Transfer" otherwise.
            aria-label={t("organizations.transfer.actionFor", { name: resource.name })}
            onClick={() => onTransfer({ type: transferableAs, id: resource.id })}
          >
            {t("organizations.transfer.action")}
          </Button>
        ) : null}
      </span>

      {/* Stripped, not rendered: a rich-editor description interpolated raw prints
          literal `<p>`. A device has no such column, hence the guard. */}
      {resource.description ? (
        <p className="text-muted-foreground mt-1 truncate text-xs">
          {stripHtml(resource.description)}
        </p>
      ) : null}

      <div className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${RESOURCE_TYPE_COLOR[resource.type]}`}
            aria-hidden
          />
          {t(`organizations.resources.types.${resource.type}`, { count: 1 })}
        </span>

        {resource.type === "device_group" ? (
          <span className="shrink-0 tabular-nums">
            {t("organizations.resources.groupMemberCount", { count: resource.memberCount })}
          </span>
        ) : null}

        {meta ? (
          <StatusBadge tone={meta.tone} className="shrink-0 rounded px-1.5 py-0">
            {meta.label}
          </StatusBadge>
        ) : null}

        {/* One string, so the space survives a wrap. The absolute date rides as the
            title, since a relative time alone cannot be cited. */}
        <time
          dateTime={resource.updatedAt}
          title={`${t("common.updated")} ${formatShortDate(resource.updatedAt, locale)}`}
          className="shrink-0 sm:ml-auto"
        >
          {`${t("common.updated")} ${formatRelativeTime(resource.updatedAt, locale)}`}
        </time>
      </div>
    </li>
  );
}
