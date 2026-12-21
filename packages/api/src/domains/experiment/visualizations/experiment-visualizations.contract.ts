import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../../shared/basic-read.ts";
import { staleListCursorError } from "../../../shared/errors.ts";
import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zCreateExperimentVisualizationBody,
  zCreateExperimentVisualizationResponse,
  zExperimentVisualization,
  zExperimentVisualizationList,
  zExperimentVisualizationSummary,
  zExperimentVisualizationPathParam,
  zListExperimentVisualizationsQuery,
  zUpdateExperimentVisualizationBody,
  zUpdateExperimentVisualizationResponse,
} from "./experiment-visualizations.schema.ts";

export const experimentVisualizationsContract = {
  // The web list needs compact rows and a few live previews. Keep the public
  // chart response and MCP tool schema independent of this presentation.
  listExperimentVisualizationSummaries: oc
    .errors(staleListCursorError)
    .meta({ name: "openjii/interactive", init: (meta) => ({ ...meta, published: false }) })
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/visualization-summaries",
        successStatus: 200,
      }),
    )
    .input(
      zExperimentIdPathParam.extend({
        afterId: z.string().guid().optional(),
        limit: z.coerce.number().int().positive().max(1000).default(1000),
      }),
    )
    .output(z.array(zExperimentVisualizationSummary)),
  listExperimentVisualizations: basicRead(
    "Find charts for an experiment. Filter by chartFamily or comma-separated ids. Use limit and offset for paging, or pass the last chart ID as afterId to continue.",
  )
    .errors(staleListCursorError)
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
