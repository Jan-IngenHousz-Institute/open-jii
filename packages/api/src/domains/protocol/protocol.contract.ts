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
    message: "Check the protocol code and device family.",
    data: z.union([
      z.object({
        code: z.literal("BAD_REQUEST"),
        issues: z.array(z.object({ rule: z.string(), path: z.string() })).min(1),
      }),
      z.object({ code: z.literal("PROTOCOL_CODE_REQUIRED") }),
    ]),
  },
};
export const protocolContract = {
  listProtocols: basicRead(
    'List protocols with the legacy filters. Prefer search_globalSearch with view="protocol". Pass search as query, keep an existing scope or replace filter="my" with scope="related", omit filter and read results from data.',
    "legacy",
  )
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/protocols",
        successStatus: 200,
        deprecated: true,
        description:
          "Use GET /api/v1/search?view=protocol. Replace filter=my with scope=related. If you already set scope, keep its value and remove filter. Keep all other filters, sorting and pagination. Rename search to query and read the list or page from data. This collection GET will be retired after mobile upgrades.",
      }),
    )
    .input(zProtocolFilterQuery)
    .output(zProtocolListResponse),
  getProtocol: basicRead(
    "Read a measurement protocol by ID to inspect its device family, description and code.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/protocols/{id}", successStatus: 200 }))
    .input(zProtocolIdPathParam)
    .output(zProtocolDetail),
  createProtocol: oc
    .errors({ ...validationErrors, ...nameConflict })
    .meta(openapi({ method: "POST", path: "/api/v1/protocols", successStatus: 201 }))
    .input(withoutUnsupportedWriteOptions(zCreateProtocolRequestBody))
    .output(zProtocol),
  updateProtocol: oc
    .errors({
      ...nameConflict,
      ...staleSourceError,
      BAD_REQUEST: {
        message:
          "Check protocol code and provide at least one editable field besides expectedRevision.",
        data: validationErrors.BAD_REQUEST.data.or(editError.BAD_REQUEST.data),
      },
    })
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/protocols/{id}",
        successStatus: 200,
        spec: requireEdit,
      }),
    )
    .input(
      withoutUnsupportedWriteOptions(
        zUpdateProtocolRequestBody.safeExtend(zProtocolIdPathParam.shape),
      ),
    )
    .output(zProtocol),
  deleteProtocol: oc
    .meta(openapi({ method: "DELETE", path: "/api/v1/protocols/{id}", successStatus: 204 }))
    .input(zProtocolIdPathParam)
    .output(z.void()),
  // Publish (monotonic private→public, gated on `manage`).
  setVisibility: oc
    .meta(
      openapi({ method: "PATCH", path: "/api/v1/protocols/{id}/visibility", successStatus: 200 }),
    )
    .input(zProtocolIdPathParam.merge(zSetVisibilityBody))
    .output(zSetVisibilityResponse),
  listCompatibleMacros: basicRead(
    "Find macros explicitly linked as compatible with a protocol. Supply the protocol ID.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/protocols/{id}/macros", successStatus: 200 }))
    .input(zProtocolIdPathParam)
    .output(zProtocolMacroList),
  addCompatibleMacros: oc
    .meta(openapi({ method: "POST", path: "/api/v1/protocols/{id}/macros", successStatus: 201 }))
    .input(zProtocolIdPathParam.merge(zAddCompatibleMacrosBody))
    .output(zProtocolMacroList),
  removeCompatibleMacro: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/protocols/{id}/macros/{macroId}",
        successStatus: 204,
      }),
    )
    .input(zProtocolMacroPathParams)
    .output(z.void()),
};
