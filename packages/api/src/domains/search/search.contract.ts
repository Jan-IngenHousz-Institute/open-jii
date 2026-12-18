import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../shared/basic-read.ts";
import { listTerm } from "../../shared/listing.ts";
import {
  zExperimentFilterQuery,
  zExperimentListResponse,
} from "../experiment/experiment.schema.ts";
import { zIotDeviceFilterQuery, zIotDeviceListResponse } from "../iot/iot.schema.ts";
import { zMacroFilterQuery, zMacroListResponse } from "../macro/macro.schema.ts";
import {
  zOrganizationDirectory,
  zOrganizationDirectoryQuery,
} from "../organization/organization.schema.ts";
import { zProtocolFilterQuery, zProtocolListResponse } from "../protocol/protocol.schema.ts";
import { zWorkbookFilterQuery, zWorkbookListResponse } from "../workbook/workbook.schema.ts";
import { zGlobalSearchQuery, zGlobalSearchResponse } from "./search.schema.ts";

// A list view applies its own filters and ordering to the entire visible set.
// Never paginate the palette's bounded results or accept filters for another view.
function listView<
  const V extends string,
  S extends z.ZodRawShape & { search: z.ZodOptional<z.ZodString> },
  R extends z.ZodType,
>(name: V, filters: z.ZodObject<S>, data: R) {
  const view = z.literal(name);
  const { search, ...fields } = filters.shape;
  return {
    input: z.strictObject({ ...fields, view, query: search.transform(listTerm) }),
    output: z.object({ view, data }),
  };
}

const experiments = listView(
  "experiment",
  zExperimentFilterQuery.omit({ filter: true }),
  zExperimentListResponse,
);
const protocols = listView(
  "protocol",
  zProtocolFilterQuery.omit({ filter: true }),
  zProtocolListResponse,
);
const macros = listView("macro", zMacroFilterQuery.omit({ filter: true }), zMacroListResponse);
const workbooks = listView(
  "workbook",
  zWorkbookFilterQuery.omit({ filter: true }),
  zWorkbookListResponse,
);
const devices = listView("device", zIotDeviceFilterQuery, zIotDeviceListResponse);
const organizations = listView("organization", zOrganizationDirectoryQuery, zOrganizationDirectory);

// The device list includes certificate metadata. Global device matches only expose
// the same summary that the existing search tool returns.
const sharedInputs = [
  zGlobalSearchQuery,
  experiments.input,
  protocols.input,
  macros.input,
  workbooks.input,
] as const;
const sharedOutputs = [
  experiments.output,
  protocols.output,
  macros.output,
  workbooks.output,
] as const;
export const zAgentSearchInput = z.discriminatedUnion("view", [
  ...sharedInputs,
  organizations.input,
]);
export const zAgentSearchOutput = z.union([
  zGlobalSearchResponse,
  z.discriminatedUnion("view", [...sharedOutputs, organizations.output]),
]);
export const zSearchInput = z.discriminatedUnion("view", [
  ...sharedInputs,
  devices.input,
  organizations.input,
]);

export const searchContract = {
  globalSearch: basicRead(
    "Search across resources by query, or set view to experiment, protocol, macro, workbook or organization to browse and filter one collection. Read collection results from data.",
  )
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/search",
        successStatus: 200,
        description:
          "Set view to browse a list with its own filters and sorting. An omitted or blank query returns the unsearched list. Omit view or use global for ranked matches across types, which require a nonblank query. Only global results use limit, types and excludeTypes.",
      }),
    )
    .input(zSearchInput)
    .output(
      z.union([
        zGlobalSearchResponse,
        z.discriminatedUnion("view", [...sharedOutputs, devices.output, organizations.output]),
      ]),
    ),
};
