import { asyncIteratorObject, oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zExperimentDataQuery,
  zExperimentDataReadBody,
  zExperimentDataResponse,
  zExperimentDistinctValuesQuery,
  zExperimentDistinctValuesResponse,
  zExperimentTableColumnsQuery,
  zExperimentTableColumnsResponse,
  zExperimentTablesEvent,
  zExperimentTablesListing,
} from "./experiment-data.schema.ts";

export const experimentDataContract = {
  getExperimentTables: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/tables",
        successStatus: 200,
        outputStructure: "detailed",
      }),
    )
    .input(zExperimentIdPathParam)
    .output(zExperimentTablesListing),
  watchExperimentTables: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/tables/changes",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam)
    .output(asyncIteratorObject(zExperimentTablesEvent)),
  getExperimentData: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/data",
        successStatus: 200,
        description:
          "A long filter list or aggregation can make this URL longer than a proxy accepts. POST /api/v1/experiments/{id}/data/query takes the same read as a JSON body.",
      }),
    )
    .input(zExperimentIdPathParam.and(zExperimentDataQuery))
    .output(zExperimentDataResponse),
  // Detailed, so the experiment read is always the one in the path, which the access guard checked.
  queryExperimentData: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/data/query",
        successStatus: 200,
        inputStructure: "detailed",
        description:
          "The read GET /api/v1/experiments/{id}/data takes, with its fields in a JSON body, for a read too long for a URL.",
      }),
    )
    .input(z.object({ params: zExperimentIdPathParam, body: zExperimentDataReadBody }))
    .output(zExperimentDataResponse),
  getDistinctColumnValues: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/data/distinct",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam.and(zExperimentDistinctValuesQuery))
    .output(zExperimentDistinctValuesResponse),
  getExperimentTableColumns: oc
    .meta(
      openapi({ method: "GET", path: "/api/v1/experiments/{id}/data/columns", successStatus: 200 }),
    )
    .input(zExperimentIdPathParam.and(zExperimentTableColumnsQuery))
    .output(zExperimentTableColumnsResponse),
};
