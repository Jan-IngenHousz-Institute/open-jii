import { createServerFn } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";
import { z } from "zod";

import { database } from "../../../db/client.server.ts";
import { SeedCommandConflict } from "../application/services/seed-command.server.ts";
import { getPacketStock } from "../application/use-cases/get-packet-stock/get-packet-stock.server.ts";
import { recordStockMovement } from "../application/use-cases/record-stock-movement/record-stock-movement.server.ts";
import { SeedError } from "../core/models/seed-error.ts";
import { recordSeedStockSchema } from "../core/models/stock-command.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

export const getSeedStock = createServerFn({ method: "GET" })
  .validator(z.strictObject({ packetId: z.uuid() }))
  .handler(async ({ data }) => {
    const packet = await getPacketStock(database().db, requestSeedAuthorization(), data.packetId);
    return {
      id: packet.id,
      code: packet.code,
      unit: packet.stockUnit,
      balance: packet.balance,
      movements: packet.movements.map((row) => ({
        id: row.id,
        kind: row.kind,
        delta: row.delta,
        before: row.before,
        after: row.after,
        createdAt: row.createdAt,
        reason: row.reason,
        correctsMovementId: row.correctsMovementId,
      })),
    };
  });
export const recordSeedStock = createServerFn({ method: "POST" })
  .validator(recordSeedStockSchema)
  .handler(async ({ data }) => {
    try {
      const result = await recordStockMovement(database().db, requestSeedAuthorization(), data);
      return { ok: true as const, ...result };
    } catch (error) {
      if (error instanceof SeedCommandConflict) {
        setResponseStatus(409);
        return {
          ok: false as const,
          code: "command_conflict" as const,
          error: error.message,
        };
      }
      // A completed domain refusal definitely rolled back. A transport error
      // remains uncertain to the browser and must reuse its exact submission.
      if (
        error instanceof SeedError &&
        error.message !== "Seeds are unavailable" &&
        error.message !== "Seed operation failed. Please retry."
      )
        return {
          ok: false as const,
          code: "refused" as const,
          error: error.message,
        };
      throw error;
    }
  });
