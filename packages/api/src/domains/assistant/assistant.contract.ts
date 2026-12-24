import { asyncIteratorObject } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { interactive } from "../../shared/disclosure.ts";
import { zPaginationQuery } from "../../shared/listing.ts";
import {
  zAssistantFeedback,
  zAssistantMemoryIdPathParam,
  zAssistantMemoryList,
  zAssistantPreferences,
  zAssistantStatus,
  zAssistantThread,
  zAssistantThreadIdPathParam,
  zAssistantThreadList,
  zAssistantThreadSummary,
  zAssistantTurn,
  zAssistantTurnEvent,
  zAssistantTurnPathParams,
  zRecordAssistantFeedbackInput,
  zRenameAssistantThreadInput,
  zSendAssistantQuestionInput,
  zWatchAssistantTurnInput,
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
  sendQuestion: interactive
    .meta(
      openapi({ method: "POST", path: "/api/v1/assistant/threads/{id}/turns", successStatus: 200 }),
    )
    .input(zSendAssistantQuestionInput)
    .output(zAssistantTurn),
  watchTurn: interactive
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/assistant/threads/{id}/turns/{turnId}/events",
        successStatus: 200,
      }),
    )
    .input(zWatchAssistantTurnInput)
    .output(asyncIteratorObject(zAssistantTurnEvent)),
  stopTurn: interactive
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/assistant/threads/{id}/turns/{turnId}/stop",
        successStatus: 200,
      }),
    )
    .input(zAssistantTurnPathParams)
    .output(zAssistantTurn),
  getStatus: interactive
    .meta(openapi({ method: "GET", path: "/api/v1/assistant/status", successStatus: 200 }))
    .input(z.object({}))
    .output(zAssistantStatus),
  getPreferences: interactive
    .meta(openapi({ method: "GET", path: "/api/v1/assistant/preferences", successStatus: 200 }))
    .input(z.object({}))
    .output(zAssistantPreferences),
  updatePreferences: interactive
    .meta(openapi({ method: "PATCH", path: "/api/v1/assistant/preferences", successStatus: 200 }))
    .input(zAssistantPreferences)
    .output(zAssistantPreferences),
  listMemories: interactive
    .meta(openapi({ method: "GET", path: "/api/v1/assistant/memory", successStatus: 200 }))
    .input(z.object({}))
    .output(zAssistantMemoryList),
  // Both also succeed when there is nothing left to delete, so every open tab ends up the same.
  deleteMemory: interactive
    .meta(openapi({ method: "DELETE", path: "/api/v1/assistant/memory/{id}", successStatus: 204 }))
    .input(zAssistantMemoryIdPathParam)
    .output(z.void()),
  deleteAllMemories: interactive
    .meta(openapi({ method: "DELETE", path: "/api/v1/assistant/memory", successStatus: 204 }))
    .output(z.void()),
};
