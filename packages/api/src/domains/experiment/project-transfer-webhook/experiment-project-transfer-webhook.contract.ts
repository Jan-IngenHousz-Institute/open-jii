import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import {
  zExperimentProjectTransferWebhookPayload,
  zExperimentProjectTransferWebhookResponse,
} from "./experiment-project-transfer-webhook.schema.ts";

export const experimentProjectTransferWebhookContract = {
  projectTransfer: oc
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/webhooks/project-transfer",
        successStatus: 201,
        description:
          "Project transfer requires an externally signed HMAC webhook request. An MCP grant alone is insufficient.",
      }),
    )
    .input(zExperimentProjectTransferWebhookPayload)
    .output(zExperimentProjectTransferWebhookResponse),
};
