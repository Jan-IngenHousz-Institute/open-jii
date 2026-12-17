import { openapi } from "@orpc/openapi";

import { basicRead } from "../../../shared/basic-read.ts";
import { zExperimentIdPathParam } from "../experiment.schema.ts";
import { zExperimentContributors } from "./experiment-contributors.schema.ts";

export const experimentContributorsContract = {
  listExperimentContributors: basicRead(
    "List visible contributors to an experiment and check its collaborator count.",
  )
    .meta(
      openapi({ method: "GET", path: "/api/v1/experiments/{id}/contributors", successStatus: 200 }),
    )
    .input(zExperimentIdPathParam)
    .output(zExperimentContributors),
};
