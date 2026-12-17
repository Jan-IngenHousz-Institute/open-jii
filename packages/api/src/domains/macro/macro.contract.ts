import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../shared/basic-read.ts";
import { nameConflict } from "../../shared/errors.ts";
import {
  editError,
  requireEdit,
  staleSourceError,
  withoutUnsupportedWriteOptions,
} from "../../shared/revision.ts";
import { zSetVisibilityBody, zSetVisibilityResponse } from "../visibility/visibility.schema.ts";
import {
  zAddCompatibleProtocolsBody,
  zCreateMacroRequestBody,
  zMacro,
  zMacroDetail,
  zMacroBatchExecutionRequestBody,
  zMacroBatchExecutionResponse,
  zMacroExecutionRequestBody,
  zMacroExecutionResponse,
  zMacroFilterQuery,
  zMacroIdPathParam,
  zMacroProtocolList,
  zMacroProtocolPathParams,
  zMacroListResponse,
  zUpdateMacroRequestBody,
} from "./macro.schema.ts";

export const macroContract = {
  listMacros: basicRead(
    'List macros with the legacy filters. Prefer search_globalSearch with view="macro". Pass search as query, keep an existing scope or replace filter="my" with scope="related", omit filter and read results from data.',
    "legacy",
  )
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/macros",
        successStatus: 200,
        deprecated: true,
        description:
          "Use GET /api/v1/search?view=macro. Replace filter=my with scope=related. If you already set scope, keep its value and remove filter. Keep all other filters, sorting and pagination. Rename search to query and read the list or page from data. This collection GET will be retired after mobile upgrades.",
      }),
    )
    .input(zMacroFilterQuery)
    .output(zMacroListResponse),
  getMacro: basicRead(
    "Inspect the source code, language and description of a macro by ID without running it.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/macros/{id}", successStatus: 200 }))
    .input(zMacroIdPathParam)
    .output(zMacroDetail),
  createMacro: oc
    .errors(nameConflict)
    .meta(openapi({ method: "POST", path: "/api/v1/macros", successStatus: 201 }))
    .input(withoutUnsupportedWriteOptions(zCreateMacroRequestBody))
    .output(zMacro),
  updateMacro: oc
    .errors({ ...editError, ...nameConflict, ...staleSourceError })
    .meta(
      openapi({
        method: "PUT",
        path: "/api/v1/macros/{id}",
        successStatus: 200,
        spec: requireEdit,
      }),
    )
    .input(
      withoutUnsupportedWriteOptions(zUpdateMacroRequestBody.safeExtend(zMacroIdPathParam.shape)),
    )
    .output(zMacro),
  deleteMacro: oc
    .meta(openapi({ method: "DELETE", path: "/api/v1/macros/{id}", successStatus: 204 }))
    .input(zMacroIdPathParam)
    .output(z.void()),
  // Publish (monotonic private→public, gated on `manage`).
  setVisibility: oc
    .meta(openapi({ method: "PATCH", path: "/api/v1/macros/{id}/visibility", successStatus: 200 }))
    .input(zMacroIdPathParam.merge(zSetVisibilityBody))
    .output(zSetVisibilityResponse),
  listCompatibleProtocols: basicRead(
    "Find protocols explicitly linked as compatible with a macro. Supply the macro ID.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/macros/{id}/protocols", successStatus: 200 }))
    .input(zMacroIdPathParam)
    .output(zMacroProtocolList),
  addCompatibleProtocols: oc
    .meta(openapi({ method: "POST", path: "/api/v1/macros/{id}/protocols", successStatus: 201 }))
    .input(zMacroIdPathParam.merge(zAddCompatibleProtocolsBody))
    .output(zMacroProtocolList),
  removeCompatibleProtocol: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/macros/{id}/protocols/{protocolId}",
        successStatus: 204,
      }),
    )
    .input(zMacroProtocolPathParams)
    .output(z.void()),
  executeMacro: oc
    .meta(openapi({ method: "POST", path: "/api/v1/macros/{id}/execute", successStatus: 200 }))
    .input(zMacroIdPathParam.merge(zMacroExecutionRequestBody))
    .output(zMacroExecutionResponse),
  executeMacroBatch: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/macros/execute-batch",
        successStatus: 200,
        description:
          "Batch macro execution requires an externally signed HMAC webhook request. An MCP grant alone is insufficient.",
      }),
    )
    .input(zMacroBatchExecutionRequestBody)
    .output(zMacroBatchExecutionResponse),
};
