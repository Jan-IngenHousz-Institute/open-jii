import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zExperimentListUploadsQuery,
  zExperimentListUploadsResponse,
} from "./experiment-uploads.schema.ts";

export const experimentUploadsContract = {
  listUploads: oc
    .meta(
      openapi({ method: "GET", path: "/api/v1/experiments/{id}/data/uploads", successStatus: 200 }),
    )
    .input(zExperimentIdPathParam.and(zExperimentListUploadsQuery))
    .output(zExperimentListUploadsResponse),
};
