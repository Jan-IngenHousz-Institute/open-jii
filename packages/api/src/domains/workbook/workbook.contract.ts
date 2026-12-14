import { oc } from "@orpc/contract";
import { z } from "zod";

import {
  staleSourceError,
  idempotencyError,
  zIdempotencyKey,
  zRowRevision,
} from "../../shared/revision.ts";
import { zSetVisibilityBody, zSetVisibilityResponse } from "../visibility/visibility.schema.ts";
import {
  zWorkbookVersion,
  zWorkbookVersionIdPathParam,
  zWorkbookVersionList,
} from "./workbook-version.schema.ts";
import {
  zCreateWorkbookRequestBody,
  zUpdateWorkbookRequestBody,
  zWorkbook,
  zWorkbookDetail,
  zWorkbookFilterQuery,
  zWorkbookIdPathParam,
  zWorkbookListResponse,
} from "./workbook.schema.ts";

export const workbookContract = {
  listWorkbooks: oc
    .route({
      method: "GET",
      path: "/api/v1/workbooks",
      successStatus: 200,
      deprecated: true,
      description:
        "Use GET /api/v1/search?view=workbook. Replace filter=my with scope=related. If you already set scope, keep its value and remove filter. Keep all other filters, sorting and pagination. Rename search to query and read the list or page from data. This collection GET will be retired after mobile upgrades.",
    })
    .input(zWorkbookFilterQuery)
    .output(zWorkbookListResponse),
  getWorkbook: oc
    .route({ method: "GET", path: "/api/v1/workbooks/{id}", successStatus: 200 })
    .input(zWorkbookIdPathParam)
    .output(zWorkbookDetail),
  createWorkbook: oc
    .errors(idempotencyError)
    .route({ method: "POST", path: "/api/v1/workbooks", successStatus: 201 })
    .input(zCreateWorkbookRequestBody)
    .output(zWorkbook),
  updateWorkbook: oc
    .errors(staleSourceError)
    .route({ method: "PATCH", path: "/api/v1/workbooks/{id}", successStatus: 200 })
    .input(zWorkbookIdPathParam.merge(zUpdateWorkbookRequestBody))
    .output(zWorkbook),
  deleteWorkbook: oc
    .route({ method: "DELETE", path: "/api/v1/workbooks/{id}", successStatus: 204 })
    .input(zWorkbookIdPathParam)
    .output(z.void()),
  // Publish (monotonic private→public, gated on `manage`).
  setVisibility: oc
    .route({ method: "PATCH", path: "/api/v1/workbooks/{id}/visibility", successStatus: 200 })
    .input(zWorkbookIdPathParam.merge(zSetVisibilityBody))
    .output(zSetVisibilityResponse),
  listWorkbookVersions: oc
    .route({ method: "GET", path: "/api/v1/workbooks/{id}/versions", successStatus: 200 })
    .input(zWorkbookIdPathParam)
    .output(zWorkbookVersionList),
  publishWorkbookVersion: oc
    .errors({ ...staleSourceError, ...idempotencyError })
    .route({ method: "POST", path: "/api/v1/workbooks/{id}/versions", successStatus: 200 })
    .input(
      zWorkbookIdPathParam.extend({
        expectedRevision: zRowRevision.optional(),
        idempotencyKey: zIdempotencyKey.optional(),
      }),
    )
    .output(zWorkbookVersion),
  getWorkbookVersion: oc
    .route({
      method: "GET",
      path: "/api/v1/workbooks/{id}/versions/{versionId}",
      successStatus: 200,
    })
    .input(zWorkbookVersionIdPathParam)
    .output(zWorkbookVersion),
};
