import { asyncIteratorObject, oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { basicRead } from "../../../shared/basic-read.ts";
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
  getExperimentTables: basicRead(
    "Find an experiment’s table identifiers, sort columns and estimated row counts. Use an identifier as tableName when reading measurements.",
  )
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
  getExperimentData: basicRead(
    "Read a page of measurements or aggregate one experiment table. Encode filters, join and aggregation as JSON strings. For structured input use experiments_queryExperimentData.",
    "query",
  )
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
  queryExperimentData: basicRead(
    "Query measurements with the experiment ID in params.id and the table, filters, join or aggregation in body. Use this for long filters or structured input.",
    "query",
  )
    .meta({ name: "openjii/query", init: (meta) => ({ ...meta, query: true }) })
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
  getDistinctColumnValues: basicRead(
    "List distinct values in a table column to choose filter values. Check truncated before treating the list as complete.",
    "distinct",
  )
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/data/distinct",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam.and(zExperimentDistinctValuesQuery))
    .output(zExperimentDistinctValuesResponse),
  getExperimentTableColumns: basicRead(
    "Inspect names and types before querying a measurement table. For a joined table, encode join as a JSON string.",
    "columns",
  )
    .meta(
      openapi({ method: "GET", path: "/api/v1/experiments/{id}/data/columns", successStatus: 200 }),
    )
    .input(zExperimentIdPathParam.and(zExperimentTableColumnsQuery))
    .output(zExperimentTableColumnsResponse),
};
