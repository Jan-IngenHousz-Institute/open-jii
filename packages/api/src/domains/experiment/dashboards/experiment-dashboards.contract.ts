import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../../shared/basic-read.ts";
import {
  editError,
  requireEdit,
  staleSourceError,
  withoutUnsupportedWriteOptions,
} from "../../../shared/revision.ts";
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
    .input(
      withoutUnsupportedWriteOptions(
        zCreateExperimentDashboardBody.safeExtend(zExperimentIdPathParam.shape),
      ),
    )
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
    .errors({ ...editError, ...staleSourceError })
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/experiments/{id}/dashboards/{dashboardId}",
        successStatus: 200,
        spec: requireEdit,
      }),
    )
    .input(
      withoutUnsupportedWriteOptions(
        zUpdateExperimentDashboardBody.safeExtend(zExperimentDashboardPathParam.shape),
      ),
    )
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
