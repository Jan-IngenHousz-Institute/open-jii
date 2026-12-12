import { oc } from "@orpc/contract";
import { z } from "zod";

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
    input: z.strictObject({ ...fields, view, query: search.unwrap().trim().min(1) }),
    output: z.object({ view, data }),
  };
}

const experiments = listView("experiment", zExperimentFilterQuery, zExperimentListResponse);
const protocols = listView("protocol", zProtocolFilterQuery, zProtocolListResponse);
const macros = listView("macro", zMacroFilterQuery, zMacroListResponse);
const workbooks = listView("workbook", zWorkbookFilterQuery, zWorkbookListResponse);
const devices = listView("device", zIotDeviceFilterQuery, zIotDeviceListResponse);
const organizations = listView("organization", zOrganizationDirectoryQuery, zOrganizationDirectory);

export const zSearchInput = z.discriminatedUnion("view", [
  zGlobalSearchQuery,
  experiments.input,
  protocols.input,
  macros.input,
  workbooks.input,
  devices.input,
  organizations.input,
]);

export const searchContract = {
  globalSearch: oc
    .route({
      method: "GET",
      path: "/api/v1/search",
      successStatus: 200,
      description:
        "Omit view for ranked matches across types. A list view returns full rows with its own filters and sorting. Only global results use limit, types and excludeTypes.",
    })
    .input(zSearchInput)
    .output(
      z.union([
        zGlobalSearchResponse,
        z.discriminatedUnion("view", [
          experiments.output,
          protocols.output,
          macros.output,
          workbooks.output,
          devices.output,
          organizations.output,
        ]),
      ]),
    ),
};
