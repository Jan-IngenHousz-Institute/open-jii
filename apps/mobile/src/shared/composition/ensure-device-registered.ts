import { ORPCError } from "@orpc/client";
import * as ExpoDevice from "expo-device";
import { getApiClient } from "~/shared/api/client";
import { createLogger } from "~/shared/observability/logger";
import {
  getDeviceIdentity,
  useDeviceIdentityStore,
  whenDeviceIdentityLoaded,
} from "~/shared/stores/device-identity-store";
import { getEnvName } from "~/shared/stores/environment-store";

const log = createLogger("device-identity");

// Keyed per environment: a dev registration's throttle or in-flight promise
// must not suppress the first prod attempt after an environment switch. User
// transitions need no key: login always triggers an unthrottled ensure.
interface EnsureState {
  inFlight: Promise<void> | null;
  lastRunAt: number;
}
const stateByEnv = new Map<string, EnsureState>();
const RETRY_DELAYS_MS = [0, 1_000, 2_000, 5_000, 10_000, 15_000, 20_000, 30_000, 45_000];

function hasConflictCode(error: unknown, code: string): boolean {
  if (!(error instanceof ORPCError) || error.status !== 409) return false;
  const data: unknown = error.data;
  return typeof data === "object" && data !== null && "code" in data && data.code === code;
}

const MIN_RERUN_INTERVAL_MS = 5 * 60 * 1000;

function ensureStateFor(envName: string): EnsureState {
  const existing = stateByEnv.get(envName);
  if (existing) {
    return existing;
  }
  const created: EnsureState = { inFlight: null, lastRunAt: 0 };
  stateByEnv.set(envName, created);
  return created;
}

/**
 * Silently registers this phone as an IoT device (idempotent server ensure).
 * Called after login and (throttled) on foreground/reconnect; every run also
 * re-attaches the caller's Cognito identity server-side, so the binding
 * self-heals. Failures never surface to the user: publishing works with the
 * locally derived thing name either way, and the next trigger retries.
 */
export async function ensureDeviceRegistered(options?: { throttle?: boolean }): Promise<void> {
  const envName = getEnvName();
  const state = ensureStateFor(envName);
  if (state.inFlight) return state.inFlight;
  if (options?.throttle && Date.now() - state.lastRunAt < MIN_RERUN_INTERVAL_MS) return;

  state.inFlight = (async () => {
    try {
      await whenDeviceIdentityLoaded();
      const identity = getDeviceIdentity();

      for (const delay of RETRY_DELAYS_MS) {
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
        if (getEnvName() !== envName) return;

        try {
          const device = await getApiClient().iot.ensureMobileDevice({
            installId: identity.installId,
            ...(ExpoDevice.modelName ? { name: ExpoDevice.modelName } : {}),
          });
          useDeviceIdentityStore
            .getState()
            .setRegistered(envName, { thingName: device.thingName, deviceId: device.id });
          state.lastRunAt = Date.now();
          return;
        } catch (err) {
          if (!hasConflictCode(err, "IOT_DEVICE_OPERATION_IN_PROGRESS")) throw err;
          state.lastRunAt = 0;
        }
      }
      log.warn("Device registration is still in progress; will retry on the next trigger");
    } catch (err) {
      if (hasConflictCode(err, "IOT_DEVICE_OWNED_BY_ANOTHER_USER")) {
        log.info("Phone already registered by another user; keeping local identity");
        state.lastRunAt = Date.now();
        return;
      }

      if (err instanceof ORPCError && err.status === 403) {
        // Feature flag off for this user: a resolved answer, so the throttle
        // applies; without it every foreground fires a doomed call.
        log.debug("Device registry disabled; skipping registration");
        state.lastRunAt = Date.now();
        return;
      }

      log.warn("Device registration attempt failed; will retry", {
        err: err instanceof Error ? err.message : String(err),
      });
    } finally {
      state.inFlight = null;
    }
  })();

  return state.inFlight;
}
