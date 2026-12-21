import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { excludedFromBasicReads } from "../../../shared/disclosure.ts";
import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zExperimentExportDownloadLinksResponse,
  zExperimentExportIdPathParam,
  zExperimentInitiateExportBody,
  zExperimentInitiateExportResponse,
  zExperimentListExportsQuery,
  zExperimentListExportsResponse,
} from "./experiment-exports.schema.ts";

export const experimentExportsContract = {
  initiateExport: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/data/exports",
        successStatus: 201,
      }),
    )
    .input(zExperimentIdPathParam.and(zExperimentInitiateExportBody))
    .output(zExperimentInitiateExportResponse),
  listExports: excludedFromBasicReads("file-attribution")
    .meta(
      openapi({ method: "GET", path: "/api/v1/experiments/{id}/data/exports", successStatus: 200 }),
    )
    .input(zExperimentIdPathParam.and(zExperimentListExportsQuery))
    .output(zExperimentListExportsResponse),
  getExportDownloadLinks: excludedFromBasicReads("access-link")
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/data/exports/{exportId}/links",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam.and(zExperimentExportIdPathParam))
    .output(zExperimentExportDownloadLinksResponse),
};
