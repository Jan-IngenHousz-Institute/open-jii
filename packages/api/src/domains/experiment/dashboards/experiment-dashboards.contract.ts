import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zCreateExperimentDashboardBody,
  zCreateExperimentDashboardResponse,
  zExperimentDashboard,
  zExperimentDashboardList,
  zExperimentDashboardPathParam,
  zListExperimentDashboardsQuery,
  zUpdateExperimentDashboardBody,
  zUpdateExperimentDashboardResponse,
} from "./experiment-dashboards.schema.ts";

export const experimentDashboardsContract = {
  listExperimentDashboards: oc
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
  getExperimentDashboard: oc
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
