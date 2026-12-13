import { createServerFn } from "@tanstack/react-start";

import { database } from "../../../db/client.server.ts";
import { ensureSession } from "../../identity/presentation/auth.functions.ts";
import { executeRequest } from "../application/services/request-commands.server.ts";
import { availableCapacity } from "../application/use-cases/read-capacity/read-capacity.server.ts";
import { readRequestBoard } from "../application/use-cases/read-request-board/read-request-board.server.ts";
import { capacityQuery, requestCommand } from "../core/models/request.ts";
export const getRequestBoard = createServerFn({ method: "GET" }).handler(async () => {
  await ensureSession();
  return readRequestBoard(database().db);
});
export const getCapacity = createServerFn({ method: "GET" })
  .validator(capacityQuery)
  .handler(async ({ data }) => {
    await ensureSession();
    return availableCapacity(database().db, data);
  });
export const runRequest = createServerFn({ method: "POST" })
  .validator(requestCommand)
  .handler(async ({ data }) => {
    const session = await ensureSession();
    return executeRequest(database().db, session.user, data);
  });
