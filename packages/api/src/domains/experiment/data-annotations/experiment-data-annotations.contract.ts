import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import {
  zExperimentAddAnnotationBody,
  zExperimentAddAnnotationsBulkBody,
  zExperimentAnnotationDeleteBulkBody,
  zExperimentAnnotationExperimentPathParam,
  zExperimentAnnotationPathParam,
  zExperimentAnnotationRowsAffected,
  zExperimentUpdateAnnotationBody,
} from "./experiment-data-annotations.schema.ts";

export const experimentDataAnnotationsContract = {
  addAnnotation: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/data/annotations",
        successStatus: 201,
      }),
    )
    .input(zExperimentAnnotationExperimentPathParam.and(zExperimentAddAnnotationBody))
    .output(zExperimentAnnotationRowsAffected),
  addAnnotationsBulk: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/data/annotations/bulk",
        successStatus: 201,
      }),
    )
    .input(zExperimentAnnotationExperimentPathParam.and(zExperimentAddAnnotationsBulkBody))
    .output(zExperimentAnnotationRowsAffected),
  updateAnnotation: oc
    .meta(
      openapi({
        method: "PATCH",
        path: "/api/v1/experiments/{id}/data/annotations/{annotationId}",
        successStatus: 200,
      }),
    )
    .input(zExperimentAnnotationPathParam.and(zExperimentUpdateAnnotationBody))
    .output(zExperimentAnnotationRowsAffected),
  deleteAnnotation: oc
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/experiments/{id}/data/annotations/{annotationId}",
        successStatus: 200,
      }),
    )
    .input(zExperimentAnnotationPathParam)
    .output(zExperimentAnnotationRowsAffected),
  deleteAnnotationsBulk: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/data/annotations/bulk-delete",
        successStatus: 200,
      }),
    )
    .input(zExperimentAnnotationExperimentPathParam.and(zExperimentAnnotationDeleteBulkBody))
    .output(zExperimentAnnotationRowsAffected),
};
