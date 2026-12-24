import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { interactive } from "../../shared/disclosure.ts";
import { zPaginationQuery } from "../../shared/listing.ts";
import {
  zAssistantFeedback,
  zAssistantPreferences,
  zAssistantThread,
  zAssistantThreadIdPathParam,
  zAssistantThreadList,
  zAssistantThreadSummary,
  zRecordAssistantFeedbackInput,
  zRenameAssistantThreadInput,
} from "./assistant.schema.ts";

export const assistantContract = {
  listThreads: interactive
    .meta(openapi({ method: "GET", path: "/api/v1/assistant/threads", successStatus: 200 }))
    .input(zPaginationQuery)
    .output(zAssistantThreadList),
  getThread: interactive
    .meta(openapi({ method: "GET", path: "/api/v1/assistant/threads/{id}", successStatus: 200 }))
    .input(zAssistantThreadIdPathParam)
    .output(zAssistantThread),
  renameThread: interactive
    .meta(openapi({ method: "PATCH", path: "/api/v1/assistant/threads/{id}", successStatus: 200 }))
    .input(zRenameAssistantThreadInput)
    .output(zAssistantThreadSummary),
  deleteThread: interactive
    .meta(openapi({ method: "DELETE", path: "/api/v1/assistant/threads/{id}", successStatus: 204 }))
    .input(zAssistantThreadIdPathParam)
    .output(z.void()),
  recordFeedback: interactive
    .meta(
      openapi({
        method: "PUT",
        path: "/api/v1/assistant/threads/{id}/feedback",
        successStatus: 200,
      }),
    )
    .input(zRecordAssistantFeedbackInput)
    .output(zAssistantFeedback),
  getPreferences: interactive
    .meta(openapi({ method: "GET", path: "/api/v1/assistant/preferences", successStatus: 200 }))
    .input(z.object({}))
    .output(zAssistantPreferences),
  updatePreferences: interactive
    .meta(openapi({ method: "PATCH", path: "/api/v1/assistant/preferences", successStatus: 200 }))
    .input(zAssistantPreferences)
    .output(zAssistantPreferences),
};
