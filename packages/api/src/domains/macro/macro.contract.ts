import { oc } from "@orpc/contract";
import { z } from "zod";

import { staleSourceError, withoutUnsupportedWriteOptions } from "../../shared/revision.ts";
import { zSetVisibilityBody, zSetVisibilityResponse } from "../visibility/visibility.schema.ts";
import {
  zAddCompatibleProtocolsBody,
  zCreateMacroRequestBody,
  zInlineMacroExecutionRequestBody,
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
  listMacros: oc
    .route({
      method: "GET",
      path: "/api/v1/macros",
      successStatus: 200,
      deprecated: true,
      description:
        "Use GET /api/v1/search?view=macro. Replace filter=my with scope=related. If you already set scope, keep its value and remove filter. Keep all other filters, sorting and pagination. Rename search to query and read the list or page from data. This collection GET will be retired after mobile upgrades.",
    })
    .input(zMacroFilterQuery)
    .output(zMacroListResponse),
  getMacro: oc
    .route({ method: "GET", path: "/api/v1/macros/{id}", successStatus: 200 })
    .input(zMacroIdPathParam)
    .output(zMacroDetail),
  createMacro: oc
    .route({ method: "POST", path: "/api/v1/macros", successStatus: 201 })
    .input(withoutUnsupportedWriteOptions(zCreateMacroRequestBody))
    .output(zMacro),
  updateMacro: oc
    .errors(staleSourceError)
    .route({ method: "PUT", path: "/api/v1/macros/{id}", successStatus: 200 })
    .input(withoutUnsupportedWriteOptions(zMacroIdPathParam.merge(zUpdateMacroRequestBody)))
    .output(zMacro),
  deleteMacro: oc
    .route({ method: "DELETE", path: "/api/v1/macros/{id}", successStatus: 204 })
    .input(zMacroIdPathParam)
    .output(z.void()),
  // Publish (monotonic private→public, gated on `manage`).
  setVisibility: oc
    .route({ method: "PATCH", path: "/api/v1/macros/{id}/visibility", successStatus: 200 })
    .input(zMacroIdPathParam.merge(zSetVisibilityBody))
    .output(zSetVisibilityResponse),
  listCompatibleProtocols: oc
    .route({ method: "GET", path: "/api/v1/macros/{id}/protocols", successStatus: 200 })
    .input(zMacroIdPathParam)
    .output(zMacroProtocolList),
  addCompatibleProtocols: oc
    .route({ method: "POST", path: "/api/v1/macros/{id}/protocols", successStatus: 201 })
    .input(zMacroIdPathParam.merge(zAddCompatibleProtocolsBody))
    .output(zMacroProtocolList),
  removeCompatibleProtocol: oc
    .route({
      method: "DELETE",
      path: "/api/v1/macros/{id}/protocols/{protocolId}",
      successStatus: 204,
    })
    .input(zMacroProtocolPathParams)
    .output(z.void()),
  executeMacro: oc
    .route({ method: "POST", path: "/api/v1/macros/{id}/execute", successStatus: 200 })
    .input(zMacroIdPathParam.merge(zMacroExecutionRequestBody))
    .output(zMacroExecutionResponse),
  executeMacroInline: oc
    .route({
      method: "POST",
      path: "/api/v1/macros/execute-inline",
      successStatus: 200,
      description:
        "Run the supplied macro without saving it. Browser sessions and personal API keys share per-user limits of 600 requests per minute and two simultaneous runs per backend task. Each fleet-wide ceiling is the number of tasks times the corresponding limit. The returned macro_id identifies this invocation only.",
    })
    .input(zInlineMacroExecutionRequestBody)
    .output(zMacroExecutionResponse),
  executeMacroBatch: oc
    .route({ method: "POST", path: "/api/v1/macros/execute-batch", successStatus: 200 })
    .input(zMacroBatchExecutionRequestBody)
    .output(zMacroBatchExecutionResponse),
};
