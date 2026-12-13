import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { database } from "../../../db/client.server.ts";
import { ensureSession } from "../../identity/presentation/auth.functions.ts";
import { resolveDeviceAsset } from "../application/use-cases/find-unit-by-serial/find-unit-by-serial.server.ts";

export const getDeviceAsset = createServerFn({ method: "GET" })
  .validator(z.object({ identifier: z.string().max(100) }))
  .handler(async ({ data }) => {
    await ensureSession();
    return resolveDeviceAsset(database().db, data.identifier);
  });
