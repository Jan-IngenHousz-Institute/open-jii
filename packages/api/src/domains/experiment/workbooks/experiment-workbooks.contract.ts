import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { staleSourceError, withoutUnsupportedWriteOptions } from "../../../shared/revision.ts";
import {
  missingWorkbookSourceError,
  zAttachWorkbookBody,
  zAttachWorkbookResponse,
  zSetWorkbookVersionBody,
} from "../../workbook/workbook-version.schema.ts";
import { zExperiment, zExperimentIdPathParam } from "../experiment.schema.ts";

export const experimentWorkbooksContract = {
  attachWorkbook: oc
    .errors({ ...staleSourceError, ...missingWorkbookSourceError })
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
    .errors(staleSourceError)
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
    .errors({ ...staleSourceError, ...missingWorkbookSourceError })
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
    .errors(staleSourceError)
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/workbook/version",
        successStatus: 200,
      }),
    )
    .input(withoutUnsupportedWriteOptions(zExperimentIdPathParam.merge(zSetWorkbookVersionBody)))
    .output(zAttachWorkbookResponse),
};
