import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { orpc } from "~/shared/api/orpc";

import { resourceLists } from "@repo/api/domains/search/resource-search";

export const lists = createTanstackQueryUtils(resourceLists(orpc.search.globalSearch.call));
