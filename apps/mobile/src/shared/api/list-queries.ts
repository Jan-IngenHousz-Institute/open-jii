import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { orpc } from "~/shared/api/orpc";

import { resourceLists } from "@repo/api/domains/search/resource-search";

// A preview update may arrive before the API. Earlier servers either require a
// keyword or ignore the view and return global matches. Only those need a retry.
export const lists = createTanstackQueryUtils(
  resourceLists(async (input, options) => {
    const result = await orpc.search.globalSearch.call(input, options).catch((error: unknown) => {
      // Before list views, global search rejected experiment keywords over 200 characters.
      const legacyLength = input.view === "experiment" && input.query && input.query.length > 200;
      if (!(error instanceof ORPCError) || error.status !== 400 || (input.query && !legacyLength)) {
        throw error;
      }
    });
    if (result !== undefined && !("results" in result)) return result;
    if (options?.signal?.aborted)
      throw options.signal.reason ?? new Error("Directory request cancelled");
    if (input.view === "experiment") {
      const { view, query: search, ...filters } = input;
      return {
        view,
        data: await orpc.experiments.listExperiments.call({ ...filters, search }, options),
      };
    }
    if (input.view === "organization") {
      const { view, query: search, ...filters } = input;
      return {
        view,
        data: await orpc.organizations.listOrganizations.call({ ...filters, search }, options),
      };
    }
    if (input.view === "protocol") {
      const { view, query: search, ...filters } = input;
      return {
        view,
        data: await orpc.protocols.listProtocols.call({ ...filters, search }, options),
      };
    }
    throw new Error("Unsupported list view");
  }),
);
