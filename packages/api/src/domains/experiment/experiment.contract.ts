import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { zSetVisibilityBody, zSetVisibilityResponse } from "../visibility/visibility.schema.ts";
import {
  zCreateExperimentBody,
  zExperiment,
  zExperimentAccess,
  zExperimentFilterQuery,
  zExperimentIdPathParam,
  zExperimentListResponse,
  zHomeExperiments,
  zHomeExperimentsQuery,
  zUpdateExperimentBody,
} from "./experiment.schema.ts";

export const experimentContract = {
  createExperiment: oc
    .meta(openapi({ method: "POST", path: "/api/v1/experiments", successStatus: 201 }))
    .input(zCreateExperimentBody)
    .output(zExperiment),
  listExperiments: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments",
        successStatus: 200,
        deprecated: true,
        description:
          "Use GET /api/v1/search?view=experiment. Replace filter=member with scope=related. If you already set scope, keep its value and remove filter. Keep all other filters, sorting and pagination. Rename search to query and read the list or page from data. This collection GET will be retired after mobile upgrades.",
      }),
    )
    .input(zExperimentFilterQuery)
    .output(zExperimentListResponse),
  listHomeExperiments: oc
    .meta(openapi({ method: "GET", path: "/api/v1/experiments/home", successStatus: 200 }))
    .input(zHomeExperimentsQuery)
    .output(zHomeExperiments),
  getExperiment: oc
    .meta(openapi({ method: "GET", path: "/api/v1/experiments/{id}", successStatus: 200 }))
    .input(zExperimentIdPathParam)
    .output(zExperiment),
  getExperimentAccess: oc
    .meta(openapi({ method: "GET", path: "/api/v1/experiments/{id}/access", successStatus: 200 }))
    .input(zExperimentIdPathParam)
    .output(zExperimentAccess),
  updateExperiment: oc
    .meta(openapi({ method: "PATCH", path: "/api/v1/experiments/{id}", successStatus: 200 }))
    .input(zExperimentIdPathParam.and(zUpdateExperimentBody))
    .output(zExperiment),
  // Publish (monotonic private→public, gated on `manage`). Separate from the
  // general update so it can be a deliberate, one-way action.
  setVisibility: oc
    .meta(
      openapi({ method: "PATCH", path: "/api/v1/experiments/{id}/visibility", successStatus: 200 }),
    )
    .input(zExperimentIdPathParam.merge(zSetVisibilityBody))
    .output(zSetVisibilityResponse),
  deleteExperiment: oc
    .meta(openapi({ method: "DELETE", path: "/api/v1/experiments/{id}", successStatus: 204 }))
    .input(zExperimentIdPathParam)
    .output(z.void()),
};
