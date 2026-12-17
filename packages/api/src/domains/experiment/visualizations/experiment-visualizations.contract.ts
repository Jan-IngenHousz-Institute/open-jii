import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zCreateExperimentVisualizationBody,
  zCreateExperimentVisualizationResponse,
  zExperimentVisualization,
  zExperimentVisualizationList,
  zExperimentVisualizationPathParam,
  zListExperimentVisualizationsQuery,
  zUpdateExperimentVisualizationBody,
  zUpdateExperimentVisualizationResponse,
} from "./experiment-visualizations.schema.ts";

export const experimentVisualizationsContract = {
  listExperimentVisualizations: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/visualizations",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam.merge(zListExperimentVisualizationsQuery))
    .output(zExperimentVisualizationList),
  createExperimentVisualization: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/visualizations",
        successStatus: 201,
      }),
    )
    .input(zExperimentIdPathParam.and(zCreateExperimentVisualizationBody))
    .output(zCreateExperimentVisualizationResponse),
  getExperimentVisualization: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/visualizations/{visualizationId}",
        successStatus: 200,
      }),
    )
    .input(zExperimentVisualizationPathParam)
    .output(zExperimentVisualization),
  updateExperimentVisualization: oc
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/experiments/{id}/visualizations/{visualizationId}",
        successStatus: 200,
      }),
    )
    .input(zExperimentVisualizationPathParam.and(zUpdateExperimentVisualizationBody))
    .output(zUpdateExperimentVisualizationResponse),
  deleteExperimentVisualization: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/experiments/{id}/visualizations/{visualizationId}",
        successStatus: 204,
      }),
    )
    .input(zExperimentVisualizationPathParam)
    .output(z.void()),
};
