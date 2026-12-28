import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../../shared/basic-read.ts";
import { staleSourceError, withoutUnsupportedWriteOptions } from "../../../shared/revision.ts";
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
  listExperimentVisualizations: basicRead(
    "Find charts for an experiment. Filter by chartFamily to narrow the list and use limit and offset for paging.",
  )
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
    .input(
      withoutUnsupportedWriteOptions(
        zCreateExperimentVisualizationBody.safeExtend(zExperimentIdPathParam.shape),
      ),
    )
    .output(zCreateExperimentVisualizationResponse),
  getExperimentVisualization: basicRead(
    "Read a chart’s configuration and data selection using the experiment ID and visualizationId.",
  )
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
    .errors(staleSourceError)
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/experiments/{id}/visualizations/{visualizationId}",
        successStatus: 200,
      }),
    )
    .input(
      withoutUnsupportedWriteOptions(
        zUpdateExperimentVisualizationBody.safeExtend(zExperimentVisualizationPathParam.shape),
      ),
    )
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
