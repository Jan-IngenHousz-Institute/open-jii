import { getProcedureContractOrThrow } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { z } from "zod";

import { contract } from "@repo/api/contract";
import type { AssistantSource } from "@repo/api/domains/assistant/assistant.schema";
import { experimentPath } from "@repo/api/domains/experiment/experiment-path";
import { searchResultPath } from "@repo/api/domains/search/search-result-path";
import { zSearchResult, zSearchResultType } from "@repo/api/domains/search/search.schema";
import type { SearchResultType } from "@repo/api/domains/search/search.schema";

/** The kind a plural word of the contract names: `macros`, or `grantee-organizations`. */
export const itemTypeNamed = (plural: string) =>
  zSearchResultType.options.find((type) => plural.replaceAll("-", "_").endsWith(`${type}s`));

/** The kind of item an operation is about, which is the last fixed word of its path. */
export function itemTypeOf(operation: string) {
  const { path } =
    getOpenAPIMeta(getProcedureContractOrThrow(contract, operation.split("."))) ?? {};
  const words = path?.split("/").filter((word) => !word.startsWith("{"));
  return itemTypeNamed(words?.at(-1) ?? "");
}

/** What tells an item apart and leads to its page. */
export const zItem = z.object({
  id: z.string(),
  // An organization has a type of its own, such as `university`.
  type: z.unknown().optional(),
  status: z.unknown().optional(),
  title: z.string().optional(),
  name: z.string().optional(),
  parent: zSearchResult.shape.parent.optional(),
  experimentId: z.string().optional(),
});

/** Null for an entry that is not an item with a page. */
export function itemSource(entry: unknown, type?: SearchResultType): AssistantSource | null {
  const item = zItem.safeParse(entry).data;
  const itemType = type ?? zSearchResultType.safeParse(item?.type).data;
  const title = item?.title ?? item?.name;
  if (!item || !itemType || !title) return null;

  const { id, status, experimentId } = item;
  const owner = experimentId
    ? ({ type: "experiment", id: experimentId, title: "" } as const)
    : null;
  const parent = item.parent ?? owner;
  const path =
    itemType === "experiment"
      ? experimentPath(id, status === "archived")
      : searchResultPath({ type: itemType, id, parent });
  return path ? { kind: "item", itemType, title, path } : null;
}
