import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../../shared/basic-read.ts";
import { staleListCursorError } from "../../../shared/errors.ts";
import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zCreateExperimentDashboardBody,
  zCreateExperimentDashboardResponse,
  zExperimentDashboard,
  zExperimentDashboardList,
  zExperimentDashboardSummary,
  zExperimentDashboardPathParam,
  zListExperimentDashboardsQuery,
  zUpdateExperimentDashboardBody,
  zUpdateExperimentDashboardResponse,
} from "./experiment-dashboards.schema.ts";

export const experimentDashboardsContract = {
  listExperimentDashboardSummaries: oc
    .errors(staleListCursorError)
    .meta({ name: "openjii/interactive", init: (meta) => ({ ...meta, published: false }) })
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/dashboard-summaries",
        successStatus: 200,
      }),
    )
    .input(
      zExperimentIdPathParam.extend({
        afterId: z.string().guid().optional(),
        limit: z.coerce.number().int().positive().max(1000).default(1000),
        offset: z.coerce.number().int().nonnegative().default(0),
      }),
    )
    .output(z.array(zExperimentDashboardSummary)),
  listExperimentDashboards: basicRead(
    "Browse dashboards for an experiment. Use limit and offset to page through layouts and widgets.",
  )
    .meta(
      openapi({ method: "GET", path: "/api/v1/experiments/{id}/dashboards", successStatus: 200 }),
    )
    .input(zExperimentIdPathParam.merge(zListExperimentDashboardsQuery))
    .output(zExperimentDashboardList),
  createExperimentDashboard: oc
    .meta(
      openapi({ method: "POST", path: "/api/v1/experiments/{id}/dashboards", successStatus: 201 }),
    )
    .input(zExperimentIdPathParam.merge(zCreateExperimentDashboardBody))
    .output(zCreateExperimentDashboardResponse),
  getExperimentDashboard: basicRead(
    "Inspect one dashboard’s layout and widgets using the experiment ID and dashboardId.",
  )
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/dashboards/{dashboardId}",
        successStatus: 200,
      }),
    )
    .input(zExperimentDashboardPathParam)
    .output(zExperimentDashboard),
  updateExperimentDashboard: oc
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/experiments/{id}/dashboards/{dashboardId}",
        successStatus: 200,
      }),
    )
    .input(zExperimentDashboardPathParam.merge(zUpdateExperimentDashboardBody))
    .output(zUpdateExperimentDashboardResponse),
  deleteExperimentDashboard: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/experiments/{id}/dashboards/{dashboardId}",
        successStatus: 204,
      }),
    )
    .input(zExperimentDashboardPathParam)
    .output(z.void()),
};
