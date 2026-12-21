import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { zExperimentIdPathParam } from "../experiment.schema.ts";
import {
  zExperimentCreateJoinRequestBody,
  zExperimentJoinRequest,
  zExperimentJoinRequestList,
  zExperimentJoinRequestPathParam,
} from "./experiment-join-requests.schema.ts";

const decisionErrors = {
  CONFLICT: {
    message: "The join request is no longer pending or the requester already has access.",
  },
};

export const experimentJoinRequestsContract = {
  // A new request returns 201; a duplicate submit returns the existing pending
  // request (idempotent) with the same fixed status.
  createJoinRequest: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/join-requests",
        successStatus: 201,
      }),
    )
    .input(zExperimentIdPathParam.and(zExperimentCreateJoinRequestBody))
    .output(zExperimentJoinRequest),
  listJoinRequests: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/join-requests",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam)
    .output(zExperimentJoinRequestList),
  getMyJoinRequest: oc
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/experiments/{id}/join-requests/me",
        successStatus: 200,
      }),
    )
    .input(zExperimentIdPathParam)
    .output(zExperimentJoinRequest),
  approveJoinRequest: oc
    .errors(decisionErrors)
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/join-requests/{requestId}/approve",
        successStatus: 200,
      }),
    )
    .input(zExperimentJoinRequestPathParam)
    .output(zExperimentJoinRequest),
  rejectJoinRequest: oc
    .errors(decisionErrors)
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/experiments/{id}/join-requests/{requestId}/reject",
        successStatus: 200,
      }),
    )
    .input(zExperimentJoinRequestPathParam)
    .output(zExperimentJoinRequest),
  cancelJoinRequest: oc
    .errors(decisionErrors)
    .meta(
      openapi({
        method: "DELETE",
        path: "/api/v1/experiments/{id}/join-requests/{requestId}",
        successStatus: 204,
      }),
    )
    .input(zExperimentJoinRequestPathParam)
    .output(z.void()),
};
