import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import {
  zExperimentCreateTransferRequestBody,
  zExperimentTransferRequest,
  zExperimentTransferRequestList,
} from "./experiment-transfer-requests.schema.ts";

export const experimentTransferRequestsContract = {
  createTransferRequest: oc
    .meta(openapi({ method: "POST", path: "/api/v1/transfer-requests", successStatus: 201 }))
    .input(zExperimentCreateTransferRequestBody)
    .output(zExperimentTransferRequest),
  listTransferRequests: oc
    .meta(openapi({ method: "GET", path: "/api/v1/transfer-requests", successStatus: 200 }))
    .output(zExperimentTransferRequestList),
};
