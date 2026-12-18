import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import {
  zCreateExperimentMetadataBody,
  zExperimentMetadata,
  zExperimentMetadataExperimentPathParam,
  zExperimentMetadataPathParam,
  zUpdateExperimentMetadataBody,
} from "./experiment-metadata.schema.ts";

export const experimentMetadataContract = {
  listExperimentMetadata: oc
    .meta(openapi({ method: "GET", path: "/api/v1/experiments/{id}/metadata", successStatus: 200 }))
    .input(zExperimentMetadataExperimentPathParam)
    .output(z.array(zExperimentMetadata)),
  createExperimentMetadata: oc
    .meta(
      openapi({ method: "POST", path: "/api/v1/experiments/{id}/metadata", successStatus: 201 }),
    )
    .input(zExperimentMetadataExperimentPathParam.merge(zCreateExperimentMetadataBody))
    .output(zExperimentMetadata),
  updateExperimentMetadata: oc
    .meta(
      openapi({
        method: "PUT",
        path: "/api/v1/experiments/{id}/metadata/{metadataId}",
        successStatus: 200,
      }),
    )
    .input(zExperimentMetadataPathParam.merge(zUpdateExperimentMetadataBody))
    .output(zExperimentMetadata),
  deleteExperimentMetadata: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/experiments/{id}/metadata/{metadataId}",
        successStatus: 204,
      }),
    )
    .input(zExperimentMetadataPathParam)
    .output(z.void()),
};
