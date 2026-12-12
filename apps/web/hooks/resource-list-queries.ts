import type { QueryUtils } from "@/lib/orpc";

import type { ExperimentFilterQuery } from "@repo/api/domains/experiment/experiment.schema";
import type { MacroFilterQuery } from "@repo/api/domains/macro/macro.schema";
import type { OrganizationDirectoryQuery } from "@repo/api/domains/organization/organization.schema";
import type { ProtocolFilterQuery } from "@repo/api/domains/protocol/protocol.schema";
import type { WorkbookFilterQuery } from "@repo/api/domains/workbook/workbook.schema";

import { withPrincipal } from "./principal-query-key";
import type { ListFilterShape, ListSortItem } from "./useListUrlState";
import type { ResourceListView } from "./useResourceList";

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

// These builders also supply the initial, unfiltered queries for server prefetch.
type Page<T> = T & { page: number };

export function experimentsListQuery(
  utils: QueryUtils,
  { archived, ...input }: Page<ExperimentFilterQuery> & { archived?: boolean },
) {
  return utils.experiments.listExperiments.queryOptions({
    input: archived ? { ...input, status: ["archived"], scope: "related" } : input,
  });
}

export function macrosListQuery(utils: QueryUtils, input: Page<MacroFilterQuery>) {
  return utils.macros.listMacros.queryOptions({ input: { ...input, fields: "summary" } });
}

export function protocolsListQuery(utils: QueryUtils, input: Page<ProtocolFilterQuery>) {
  return utils.protocols.listProtocols.queryOptions({ input });
}

export function workbooksListQuery(utils: QueryUtils, input: Page<WorkbookFilterQuery>) {
  return utils.workbooks.listWorkbooks.queryOptions({ input });
}

export function organizationsListQuery(
  utils: QueryUtils,
  userId: string | undefined,
  view: OrganizationDirectoryQuery,
) {
  const input = { ...view, search: view.search?.trim() };
  const directory = utils.organizations.listOrganizations;
  return directory.queryOptions({
    input,
    queryKey: withPrincipal(directory.queryKey({ input }), userId),
  });
}
