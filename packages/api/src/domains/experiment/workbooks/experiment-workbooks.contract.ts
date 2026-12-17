import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import {
  zAttachWorkbookBody,
  zAttachWorkbookResponse,
  zSetWorkbookVersionBody,
} from "../../workbook/workbook-version.schema.ts";
import { zExperiment, zExperimentIdPathParam } from "../experiment.schema.ts";

export const experimentWorkbooksContract = {
  attachWorkbook: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/workbook/attach",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam.merge(zAttachWorkbookBody))
    .output(zAttachWorkbookResponse),
  detachWorkbook: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/workbook/detach",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam)
    .output(zExperiment.omit({ anonymizeContributors: true })),
  upgradeWorkbookVersion: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/workbook/upgrade",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam)
    .output(zAttachWorkbookResponse),
  setWorkbookVersion: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/workbook/version",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam.merge(zSetWorkbookVersionBody))
    .output(zAttachWorkbookResponse),
};
