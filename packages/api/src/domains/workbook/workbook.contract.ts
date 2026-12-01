import { oc } from "@orpc/contract";
import { z } from "zod";

import { zSetVisibilityBody, zSetVisibilityResponse } from "../visibility/visibility.schema.js";
import {
  zWorkbookVersion,
  zWorkbookVersionIdPathParam,
  zWorkbookVersionList,
} from "./workbook-version.schema.js";
import {
  zCreateWorkbookRequestBody,
  zUpdateWorkbookRequestBody,
  zWorkbook,
  zWorkbookDetail,
  zWorkbookFilterQuery,
  zWorkbookIdPathParam,
  zWorkbookListResponse,
} from "./workbook.schema.js";

export const workbookContract = {
  listWorkbooks: oc
    .route({ method: "GET", path: "/api/v1/workbooks", successStatus: 200 })
    .input(zWorkbookFilterQuery)
    .output(zWorkbookListResponse),
  getWorkbook: oc
    .route({ method: "GET", path: "/api/v1/workbooks/{id}", successStatus: 200 })
    .input(zWorkbookIdPathParam)
    .output(zWorkbookDetail),
  createWorkbook: oc
    .route({ method: "POST", path: "/api/v1/workbooks", successStatus: 201 })
    .input(zCreateWorkbookRequestBody)
    .output(zWorkbook),
  updateWorkbook: oc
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
    .route({ method: "POST", path: "/api/v1/workbooks/{id}/versions", successStatus: 200 })
    .input(zWorkbookIdPathParam)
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
