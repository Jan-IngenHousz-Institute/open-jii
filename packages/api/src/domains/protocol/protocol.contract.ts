import { oc } from "@orpc/contract";
import { z } from "zod";

import { zSetVisibilityBody, zSetVisibilityResponse } from "../visibility/visibility.schema.ts";
import {
  zAddCompatibleMacrosBody,
  zCreateProtocolRequestBody,
  zProtocol,
  zProtocolDetail,
  zProtocolFilterQuery,
  zProtocolIdPathParam,
  zProtocolMacroList,
  zProtocolListResponse,
  zProtocolMacroPathParams,
  zUpdateProtocolRequestBody,
} from "./protocol.schema.ts";

const validationErrors = {
  BAD_REQUEST: {
    data: z.object({
      code: z.string(),
      issues: z.array(z.object({ rule: z.string(), path: z.string() })).optional(),
    }),
  },
};
export const protocolContract = {
  listProtocols: oc
    .route({
      method: "GET",
      path: "/api/v1/protocols",
      successStatus: 200,
      deprecated: true,
      description:
        "Use GET /api/v1/search?view=protocol. Replace filter=my with scope=related. If you already set scope, keep its value and remove filter. Keep all other filters, sorting and pagination. Rename search to query and read the list or page from data. This collection GET will be retired after mobile upgrades.",
    })
    .input(zProtocolFilterQuery)
    .output(zProtocolListResponse),
  getProtocol: oc
    .route({ method: "GET", path: "/api/v1/protocols/{id}", successStatus: 200 })
    .input(zProtocolIdPathParam)
    .output(zProtocolDetail),
  createProtocol: oc
    .errors(validationErrors)
    .route({ method: "POST", path: "/api/v1/protocols", successStatus: 201 })
    .input(zCreateProtocolRequestBody)
    .output(zProtocol),
  updateProtocol: oc
    .errors(validationErrors)
    .route({ method: "PATCH", path: "/api/v1/protocols/{id}", successStatus: 200 })
    .input(zProtocolIdPathParam.merge(zUpdateProtocolRequestBody))
    .output(zProtocol),
  deleteProtocol: oc
    .route({ method: "DELETE", path: "/api/v1/protocols/{id}", successStatus: 204 })
    .input(zProtocolIdPathParam)
    .output(z.void()),
  // Publish (monotonic private→public, gated on `manage`).
  setVisibility: oc
    .route({ method: "PATCH", path: "/api/v1/protocols/{id}/visibility", successStatus: 200 })
    .input(zProtocolIdPathParam.merge(zSetVisibilityBody))
    .output(zSetVisibilityResponse),
  listCompatibleMacros: oc
    .route({ method: "GET", path: "/api/v1/protocols/{id}/macros", successStatus: 200 })
    .input(zProtocolIdPathParam)
    .output(zProtocolMacroList),
  addCompatibleMacros: oc
    .route({ method: "POST", path: "/api/v1/protocols/{id}/macros", successStatus: 201 })
    .input(zProtocolIdPathParam.merge(zAddCompatibleMacrosBody))
    .output(zProtocolMacroList),
  removeCompatibleMacro: oc
    .route({
      method: "DELETE",
      path: "/api/v1/protocols/{id}/macros/{macroId}",
      successStatus: 204,
    })
    .input(zProtocolMacroPathParams)
    .output(z.void()),
};
