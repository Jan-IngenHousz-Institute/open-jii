import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../shared/basic-read.ts";
import {
  editError,
  requireEdit,
  staleSourceError,
  withoutUnsupportedWriteOptions,
  zRowRevision,
} from "../../shared/revision.ts";
import { zSetVisibilityBody, zSetVisibilityResponse } from "../visibility/visibility.schema.ts";
import {
  missingWorkbookSourceError,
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
  listWorkbooks: basicRead(
    'List workbooks with the legacy filters. Prefer search_globalSearch with view="workbook". Pass search as query, keep an existing scope or replace filter="my" with scope="related", omit filter and read results from data.',
    "legacy",
  )
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/workbooks",
        successStatus: 200,
        deprecated: true,
        description:
          "Use GET /api/v1/search?view=workbook. Replace filter=my with scope=related. If you already set scope, keep its value and remove filter. Keep all other filters, sorting and pagination. Rename search to query and read the list or page from data. This collection GET will be retired after mobile upgrades.",
      }),
    )
    .input(zWorkbookFilterQuery)
    .output(zWorkbookListResponse),
  getWorkbook: basicRead(
    "Read the current workbook by ID, including cells and metadata. For a published snapshot use workbooks_getWorkbookVersion.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/workbooks/{id}", successStatus: 200 }))
    .input(zWorkbookIdPathParam)
    .output(zWorkbookDetail),
  createWorkbook: oc
    .meta(openapi({ method: "POST", path: "/api/v1/workbooks", successStatus: 201 }))
    .input(withoutUnsupportedWriteOptions(zCreateWorkbookRequestBody))
    .output(zWorkbook),
  updateWorkbook: oc
    .errors({ ...editError, ...staleSourceError })
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/workbooks/{id}",
        successStatus: 200,
        spec: requireEdit,
      }),
    )
    .input(
      withoutUnsupportedWriteOptions(
        zUpdateWorkbookRequestBody.safeExtend(zWorkbookIdPathParam.shape),
      ),
    )
    .output(zWorkbook),
  deleteWorkbook: oc
    .meta(openapi({ method: "DELETE", path: "/api/v1/workbooks/{id}", successStatus: 204 }))
    .input(zWorkbookIdPathParam)
    .output(z.void()),
  // Publish (monotonic private→public, gated on `manage`).
  setVisibility: oc
    .meta(
      openapi({ method: "PATCH", path: "/api/v1/workbooks/{id}/visibility", successStatus: 200 }),
    )
    .input(zWorkbookIdPathParam.merge(zSetVisibilityBody))
    .output(zSetVisibilityResponse),
  listWorkbookVersions: basicRead(
    "List published workbook versions and their creation dates. Use an entry’s ID as versionId to read that snapshot.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/workbooks/{id}/versions", successStatus: 200 }))
    .input(zWorkbookIdPathParam)
    .output(zWorkbookVersionList),
  publishWorkbookVersion: oc
    .errors({ ...staleSourceError, ...missingWorkbookSourceError })
    .meta(openapi({ method: "POST", path: "/api/v1/workbooks/{id}/versions", successStatus: 200 }))
    .input(
      withoutUnsupportedWriteOptions(
        zWorkbookIdPathParam.extend({ expectedRevision: zRowRevision.optional() }),
      ),
    )
    .output(zWorkbookVersion),
  getWorkbookVersion: basicRead(
    "Read a published snapshot using the workbook ID and versionId. Inspect its cells, metadata and any saved protocol or macro snapshots.",
  )
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/workbooks/{id}/versions/{versionId}",
        successStatus: 200,
      }),
    )
    .input(zWorkbookVersionIdPathParam)
    .output(zWorkbookVersion),
};
