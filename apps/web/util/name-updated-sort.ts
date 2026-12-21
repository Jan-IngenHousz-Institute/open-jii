import { z } from "zod";

/**
 * The sort a list of one experiment's dashboards or charts accepts in its URL. Local, since
 * these lists hold every row at once and never send the sort to the API.
 */
export const zNameUpdatedSort = z
  .array(z.object({ field: z.enum(["name", "updatedAt"]), direction: z.enum(["asc", "desc"]) }))
  .max(2);

export type NameUpdatedSort = z.infer<typeof zNameUpdatedSort>;
export type NameUpdatedSortField = NameUpdatedSort[number]["field"];

interface NamedAndUpdated {
  name: string;
  updatedAt: string;
}

export const newestUpdateFirst = (a: { updatedAt: string }, b: { updatedAt: string }) =>
  Date.parse(b.updatedAt) - Date.parse(a.updatedAt);

/**
 * The rows in the order `sort` asks for, each field in turn, with the newest update first for
 * whatever the sort leaves tied. An empty sort is that default. Returns a new array.
 */
export function sortByNameAndUpdated<T extends NamedAndUpdated>(
  items: readonly T[],
  sort: NameUpdatedSort,
): T[] {
  // Parse each timestamp once, even when a large list is in random order.
  return items
    .map((item) => ({ item, updated: Date.parse(item.updatedAt) }))
    .sort((a, b) => {
      for (const { field, direction } of sort) {
        const order =
          field === "name" ? a.item.name.localeCompare(b.item.name) : a.updated - b.updated;
        if (order !== 0) return direction === "asc" ? order : -order;
      }
      return b.updated - a.updated;
    })
    .map(({ item }) => item);
}
