import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { database } from "../../../db/client.server.ts";
import { ensureAdmin, ensureSession } from "../../identity/presentation/auth.functions.ts";
import { syncConfiguredTelemetry } from "../application/services/telemetry-runtime.server.ts";
import { acceptObservedKit } from "../application/use-cases/accept-observed-kit/accept-observed-kit.server.ts";
import { dismissDiscoveries } from "../application/use-cases/dismiss-discoveries/dismiss-discoveries.server.ts";
import { listDiscoveries } from "../application/use-cases/list-discoveries/list-discoveries.server.ts";
import { listSyncRuns } from "../application/use-cases/list-sync-runs/list-sync-runs.server.ts";
import { registerDiscoveries } from "../application/use-cases/register-discoveries/register-discoveries.server.ts";
import { telemetryAvailability } from "../core/rules/telemetry-config.ts";

export const syncNow = createServerFn({ method: "POST" }).handler(async () => {
  await ensureAdmin();
  return syncConfiguredTelemetry(database(), process.env);
});

export const getTelemetryAvailability = createServerFn({
  method: "GET",
}).handler(async () => {
  await ensureSession();
  return telemetryAvailability(process.env);
});

export const getUnregistered = createServerFn({ method: "GET" }).handler(async () => {
  await ensureSession();
  return listDiscoveries(database().db);
});
const ids = z.object({ ids: z.array(z.uuid()).min(1).max(1000) });
export const registerCandidates = createServerFn({ method: "POST" })
  .validator(ids)
  .handler(async ({ data }) => {
    const session = await ensureSession();
    return registerDiscoveries(database().db, session.user, data.ids);
  });
export const dismissCandidates = createServerFn({ method: "POST" })
  .validator(ids)
  .handler(async ({ data }) => {
    const session = await ensureSession();
    return dismissDiscoveries(database().db, session.user, data.ids);
  });
export const acceptTelemetryKit = createServerFn({ method: "POST" })
  .validator(
    z.object({
      tag: z.string().min(1),
      observedAt: z.iso.datetime({ offset: true }),
    }),
  )
  .handler(async ({ data }) => {
    const session = await ensureSession();
    return acceptObservedKit(database().db, session.user, data);
  });
export const getSyncRuns = createServerFn({ method: "GET" }).handler(async () => {
  await ensureAdmin();
  return listSyncRuns(database().db);
});
