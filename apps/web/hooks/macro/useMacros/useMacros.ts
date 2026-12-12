import { macrosListQuery, pageInput } from "@/hooks/resource-list-queries";
import { orpc } from "@/lib/orpc";

import { zMacroLanguage, zMacroSort } from "@repo/api/domains/macro/macro.schema";
import { zVisibility } from "@repo/api/domains/visibility/visibility.schema";

import { useResourceList } from "../../useResourceList";

const MACRO_LIST_FILTERS = { language: zMacroLanguage, visibility: zVisibility };

/** The macros list: language and visibility filters, search and sort in the URL, server-paged. */
export function useMacros() {
  return useResourceList({
    searchKey: "q",
    filters: MACRO_LIST_FILTERS,
    sort: zMacroSort,
    query: (view) => macrosListQuery(orpc, pageInput(view)),
  });
}
