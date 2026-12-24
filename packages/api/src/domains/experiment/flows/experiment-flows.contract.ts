import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { basicRead } from "../../../shared/basic-read.ts";
import { staleSourceError, withoutUnsupportedWriteOptions } from "../../../shared/revision.ts";
import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zExperimentFlow,
  zExperimentUpsertFlowBody,
  zUpdateExperimentFlowBody,
} from "./experiment-flows.schema.ts";

export const experimentFlowsContract = {
  getFlow: basicRead(
    "Read an experiment’s workflow graph to inspect measurement steps and their connections.",
  )
    .meta(openapi({ method: "GET", path: "/api/v1/experiments/{id}/flow", successStatus: 200 }))
    .input(zExperimentIdPathParam)
    .output(zExperimentFlow),
  createFlow: oc
    .meta(openapi({ method: "POST", path: "/api/v1/experiments/{id}/flow", successStatus: 201 }))
    .input(
      withoutUnsupportedWriteOptions(
        zExperimentUpsertFlowBody.safeExtend(zExperimentIdPathParam.shape),
      ),
    )
    .output(zExperimentFlow),
  updateFlow: oc
    .errors(staleSourceError)
    .meta(openapi({ method: "PUT", path: "/api/v1/experiments/{id}/flow", successStatus: 200 }))
    .input(
      withoutUnsupportedWriteOptions(
        zUpdateExperimentFlowBody.safeExtend(zExperimentIdPathParam.shape),
      ),
    )
    .output(zExperimentFlow),
};
