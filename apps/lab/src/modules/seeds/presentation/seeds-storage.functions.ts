import { createServerFn } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";
import { z } from "zod";

import { database } from "../../../db/client.server.ts";
import { SeedCommandConflict } from "../application/services/seed-command.server.ts";
import { createPlace } from "../application/use-cases/create-place/create-place.server.ts";
import { getPacketPlace } from "../application/use-cases/get-packet-place/get-packet-place.server.ts";
import { listPlaces } from "../application/use-cases/list-places/list-places.server.ts";
import { movePacket } from "../application/use-cases/move-packet/move-packet.server.ts";
import { removePlace } from "../application/use-cases/remove-place/remove-place.server.ts";
import { SeedError } from "../core/models/seed-error.ts";
import {
  createSeedPlaceSchema,
  moveSeedPacketSchema,
  removeSeedPlaceSchema,
} from "../core/models/storage.ts";
import { requestSeedAuthorization } from "./seeds.functions.ts";

async function result<T>(work: () => Promise<T>) {
  try {
    return { ok: true as const, ...(await work()) };
  } catch (error) {
    if (error instanceof SeedCommandConflict) {
      setResponseStatus(409);
      return {
        ok: false as const,
        code: "command_conflict" as const,
        error: error.message,
      };
    }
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
}
export const getSeedStorage = createServerFn({ method: "GET" }).handler(() =>
  listPlaces(database().db, requestSeedAuthorization()),
);
export const getSeedPacketStorage = createServerFn({ method: "GET" })
  .validator(z.strictObject({ packetId: z.uuid() }))
  .handler(({ data }) => getPacketPlace(database().db, requestSeedAuthorization(), data.packetId));
export const createSeedPlace = createServerFn({ method: "POST" })
  .validator(createSeedPlaceSchema)
  .handler(({ data }) =>
    result(() => createPlace(database().db, requestSeedAuthorization(), data)),
  );
export const removeSeedPlace = createServerFn({ method: "POST" })
  .validator(removeSeedPlaceSchema)
  .handler(({ data }) =>
    result(() => removePlace(database().db, requestSeedAuthorization(), data)),
  );
export const moveSeedPacket = createServerFn({ method: "POST" })
  .validator(moveSeedPacketSchema)
  .handler(({ data }) => result(() => movePacket(database().db, requestSeedAuthorization(), data)));
