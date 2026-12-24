import { asyncIteratorObject } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { interactive } from "../../shared/disclosure.ts";
import { zPaginationQuery } from "../../shared/listing.ts";
import {
  zApplyAssistantChangeInput,
  zAssistantChange,
  zAssistantChangePathParams,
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
  zAssistantUndo,
  zAssistantUndoList,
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
  getChange: interactive
    .meta(
      openapi({
        method: "GET",
        path: "/api/v1/assistant/threads/{id}/changes/{changeId}",
        successStatus: 200,
      }),
    )
    .input(zAssistantChangePathParams)
    .output(zAssistantChange),
  applyChange: interactive
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/assistant/threads/{id}/changes/{changeId}/apply",
        successStatus: 200,
      }),
    )
    .input(zApplyAssistantChangeInput)
    .output(zAssistantChange),
  rejectChange: interactive
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/assistant/threads/{id}/changes/{changeId}/reject",
        successStatus: 200,
      }),
    )
    .input(zAssistantChangePathParams)
    .output(zAssistantChange),
  undoChange: interactive
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/assistant/threads/{id}/changes/{changeId}/undo",
        successStatus: 200,
      }),
    )
    .input(zAssistantChangePathParams)
    .output(zAssistantUndo),
  undoTurn: interactive
    .meta(
      openapi({
        method: "POST",
        path: "/api/v1/assistant/threads/{id}/turns/{turnId}/undo",
        successStatus: 200,
      }),
    )
    .input(zAssistantTurnPathParams)
    .output(zAssistantUndoList),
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
