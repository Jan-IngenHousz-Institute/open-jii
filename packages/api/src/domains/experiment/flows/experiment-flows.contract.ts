import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { zExperimentIdPathParam } from "../experiment.schema.ts";
import { zExperimentFlow, zExperimentUpsertFlowBody } from "./experiment-flows.schema.ts";

export const experimentFlowsContract = {
  getFlow: oc
    .meta(openapi({ method: "GET", path: "/api/v1/experiments/{id}/flow", successStatus: 200 }))
    .input(zExperimentIdPathParam)
    .output(zExperimentFlow),
  createFlow: oc
    .meta(openapi({ method: "POST", path: "/api/v1/experiments/{id}/flow", successStatus: 201 }))
    .input(zExperimentIdPathParam.and(zExperimentUpsertFlowBody))
    .output(zExperimentFlow),
  updateFlow: oc
    .meta(openapi({ method: "PUT", path: "/api/v1/experiments/{id}/flow", successStatus: 200 }))
    .input(zExperimentIdPathParam.and(zExperimentUpsertFlowBody))
    .output(zExperimentFlow),
};
