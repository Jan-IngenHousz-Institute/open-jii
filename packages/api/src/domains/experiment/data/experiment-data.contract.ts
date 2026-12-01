import { eventIterator, oc } from "@orpc/contract";

import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zExperimentDataQuery,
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
    .route({
      method: "GET",
      path: "/api/v1/experiments/{id}/tables",
      successStatus: 200,
      outputStructure: "detailed",
    })
    .input(zExperimentIdPathParam)
    .output(zExperimentTablesListing),
  watchExperimentTables: oc
    .route({ method: "GET", path: "/api/v1/experiments/{id}/tables/changes", successStatus: 200 })
    .input(zExperimentIdPathParam)
    .output(eventIterator(zExperimentTablesEvent)),
  getExperimentData: oc
    .route({ method: "GET", path: "/api/v1/experiments/{id}/data", successStatus: 200 })
    .input(zExperimentIdPathParam.and(zExperimentDataQuery))
    .output(zExperimentDataResponse),
  getDistinctColumnValues: oc
    .route({ method: "GET", path: "/api/v1/experiments/{id}/data/distinct", successStatus: 200 })
    .input(zExperimentIdPathParam.and(zExperimentDistinctValuesQuery))
    .output(zExperimentDistinctValuesResponse),
  getExperimentTableColumns: oc
    .route({ method: "GET", path: "/api/v1/experiments/{id}/data/columns", successStatus: 200 })
    .input(zExperimentIdPathParam.and(zExperimentTableColumnsQuery))
    .output(zExperimentTableColumnsResponse),
};
