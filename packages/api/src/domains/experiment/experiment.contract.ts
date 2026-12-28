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
    .errors({
      ...nameConflict,
      BAD_REQUEST: {
        message: "The experiment name is taken. Choose a different name.",
        data: z.object({ code: z.literal("EXPERIMENT_NAME_TAKEN") }),
      },
    })
    .meta(openapi({ method: "POST", path: "/api/v1/experiments", successStatus: 201 }))
    .input(withoutUnsupportedWriteOptions(zCreateExperimentBody))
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
  listHomeExperiments: basicRead(
    "List the experiments shown on your home page. Set limit to request fewer entries.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/experiments/home", successStatus: 200 }))
    .input(zHomeExperimentsQuery)
    .output(zHomeExperiments),
  getExperiment: basicRead(
    "Read an experiment by ID, including its status, visibility and linked workbook and version IDs.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/experiments/{id}", successStatus: 200 }))
    .input(zExperimentIdPathParam)
    .output(zExperiment),
  getExperimentAccess: basicRead(
    "Check your membership and available actions for an experiment before requesting its data.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/experiments/{id}/access", successStatus: 200 }))
    .input(zExperimentIdPathParam)
    .output(zExperimentAccess),
  updateExperiment: oc
    .errors({ ...editError, ...nameConflict, ...staleSourceError })
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/experiments/{id}",
        successStatus: 200,
        description:
          "Update experiment details. To replace locations, use PUT /api/v1/experiments/{id}/locations with manage access.",
        spec: requireEdit,
      }),
    )
    .input(
      withoutUnsupportedWriteOptions(
        zUpdateExperimentBody.safeExtend(zExperimentIdPathParam.shape),
      ),
    )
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
