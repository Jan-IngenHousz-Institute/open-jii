import type { QueryUtils } from "@/lib/orpc";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import type { z } from "zod";

import type { ExperimentFilterQuery } from "@repo/api/domains/experiment/experiment.schema";
import type { zMacroFilterQuery } from "@repo/api/domains/macro/macro.schema";
import type { OrganizationDirectoryQuery } from "@repo/api/domains/organization/organization.schema";
import type { ProtocolFilterQuery } from "@repo/api/domains/protocol/protocol.schema";
import { resourceLists } from "@repo/api/domains/search/resource-search";
import type { WorkbookFilterQuery } from "@repo/api/domains/workbook/workbook.schema";

import { withPrincipal } from "./principal-query-key";
import type { ListFilterShape, ListSortItem } from "./useListUrlState";
import type { ResourceListView } from "./useResourceList";

export function listQueries(utils: QueryUtils) {
  return createTanstackQueryUtils(resourceLists(utils.search.globalSearch.call));
}

/** Leaving sort unset lets the server rank a search and choose the browse order otherwise. */
export function listInput<S extends ListFilterShape, T extends ListSortItem>({
  filters,
  search,
  sort,
}: ResourceListView<S, T>) {
  const selected: Partial<typeof filters> = {};
  for (const key in filters) {
    if (filters[key].length) selected[key] = filters[key];
  }
  return {
    ...selected,
    search: search.trim() ? search : undefined,
    sort: sort.length ? sort : undefined,
  };
}

export function pageInput<S extends ListFilterShape, T extends ListSortItem>(
  view: ResourceListView<S, T>,
) {
  return { ...listInput(view), page: view.page };
}

// Pickers omit the page. Overviews and their server prefetch use the same builders.
export function experimentsListQuery(
  utils: QueryUtils,
  { archived, ...input }: ExperimentFilterQuery & { page: number; archived?: boolean },
) {
  return listQueries(utils).experiments.listExperiments.queryOptions({
    input: archived ? { ...input, status: ["archived"], scope: "related" } : input,
  });
}

export function macrosListQuery(utils: QueryUtils, input: z.input<typeof zMacroFilterQuery>) {
  return listQueries(utils).macros.listMacros.queryOptions({
    input: { ...input, fields: "summary" },
  });
}

export function protocolsListQuery(utils: QueryUtils, input: ProtocolFilterQuery) {
  return listQueries(utils).protocols.listProtocols.queryOptions({ input });
}

export function workbooksListQuery(utils: QueryUtils, input: WorkbookFilterQuery) {
  return listQueries(utils).workbooks.listWorkbooks.queryOptions({ input });
}

export function organizationsListQuery(
  utils: QueryUtils,
  userId: string | undefined,
  view: OrganizationDirectoryQuery,
) {
  const input = { ...view, search: view.search?.trim() };
  const directory = listQueries(utils).organizations.listOrganizations;
  return directory.queryOptions({
    input,
    queryKey: withPrincipal(directory.queryKey({ input }), userId),
  });
}
