import { focusManager, onlineManager } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { getCachedSession } from "~/features/auth/services/session-cache";
import { lists } from "~/shared/api/list-queries";
import { orpc } from "~/shared/api/orpc";
import { createLogger } from "~/shared/observability/logger";
import { trackProductEvent } from "~/shared/observability/product-events";

import { listItems } from "@repo/api/shared/listing";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

const log = createLogger("prefetch");

let inFlight: Promise<void> | null = null;
let lastRunAt = 0;
const MIN_RERUN_INTERVAL_MS = 2 * 60 * 1000;

let retryTimer: ReturnType<typeof setTimeout> | undefined;
const FIRST_RETRY_MS = 30 * 1000;
const MAX_RETRY_MS = 5 * 60 * 1000;

class MissingWorkbookVersionError extends Error {}

/**
 * Prefetches all experiment data needed for offline use. Called after login and
 * (throttled) on foreground/reconnect so a precache left incomplete while
 * offline heals without a re-login. Concurrent calls share the in-flight run;
 * a restart waits until none is running, since a cache reset may have cancelled it.
 * A run that failed with an error that can be retried tries again by itself.
 */
export async function prefetchOfflineData(
  queryClient: QueryClient,
  userId?: string,
  options?: { throttle?: boolean; restart?: boolean },
): Promise<void> {
  if (options?.restart) {
    while (inFlight) await inFlight;
  }
  if (inFlight) return inFlight;
  if (options?.throttle && Date.now() - lastRunAt < MIN_RERUN_INTERVAL_MS) return;

  return runPrefetch(queryClient, userId, FIRST_RETRY_MS);
}

function runPrefetch(
  queryClient: QueryClient,
  userId: string | undefined,
  retryDelayMs: number,
): Promise<void> {
  clearTimeout(retryTimer);
  // An earlier success must not hold back the next reconnect if this run fails.
  lastRunAt = 0;

  inFlight = (async () => {
    let shouldRetry = false;
    try {
      const errors = await _prefetchOfflineData(queryClient, userId);
      const failures = errors.length;
      shouldRetry = errors.some(isRetryablePrefetchError);
      // Only a fully-successful run counts as "recent"; a partial run stays
      // eligible for an immediate retry on the next reconnect/foreground.
      if (failures === 0) lastRunAt = Date.now();
      trackProductEvent("offline_data:prefetch_finish", {
        status: failures === 0 ? "ok" : "partial",
        failures,
      });
    } catch (err) {
      shouldRetry = isRetryablePrefetchError(err);
      log[shouldRetry ? "warn" : "error"]("Failed to prefetch offline data", {
        err: err instanceof Error ? err.message : String(err),
      });
      trackProductEvent("offline_data:prefetch_finish", { status: "failed", failures: 0 });
    } finally {
      inFlight = null;
    }
    if (shouldRetry) scheduleRetry(queryClient, userId, retryDelayMs);
  })();

  return inFlight;
}

function scheduleRetry(queryClient: QueryClient, userId: string | undefined, delayMs: number) {
  retryTimer = setTimeout(() => {
    const signedInUserId = getCachedSession()?.user?.id;
    // A login whose session lookup failed starts without a user id. Until the
    // session is saved, reconnecting and returning to the app download nothing.
    if (!userId && !signedInUserId) {
      scheduleRetry(queryClient, userId, delayMs);
      return;
    }
    if (!signedInUserId || (userId && userId !== signedInUserId)) return;

    // Reconnecting and returning to the app start a download of their own.
    if (!onlineManager.isOnline() || !focusManager.isFocused()) return;

    void runPrefetch(queryClient, signedInUserId, Math.min(delayMs * 2, MAX_RETRY_MS));
  }, delayMs);
}

function isRetryablePrefetchError(error: unknown): boolean {
  if (error instanceof MissingWorkbookVersionError) return false;
  const status = getOpenAPIError(error)?.status;
  // A dropped connection or a timeout never got an answer, so it has no status.
  return status === undefined || status === 408 || status === 429 || status >= 500;
}

async function _prefetchOfflineData(queryClient: QueryClient, userId?: string): Promise<unknown[]> {
  const profileErrors: Promise<unknown[]> = userId
    ? queryClient
        .fetchQuery(
          orpc.users.getUserProfile.queryOptions({
            input: { id: userId },
            staleTime: 0,
            meta: { suppressToast: true },
          }),
        )
        .then(
          () => [],
          (err) => {
            // 404 is expected for accounts that haven't finished web registration.
            if (getOpenAPIError(err)?.status === 404) return [];
            log.warn("user profile prefetch failed", {
              err: err instanceof Error ? err.message : String(err),
            });
            return [err];
          },
        )
    : Promise.resolve([]);

  const experimentsResponse = await queryClient.fetchQuery(
    lists.experiments.listExperiments.queryOptions({
      input: { scope: "related" },
      staleTime: 0,
      // Reachable from a background reconnect/foreground refetch; stay silent.
      meta: { suppressToast: true },
    }),
  );

  const experiments = listItems(experimentsResponse);

  // Cache each workbook version (cells + pinned snapshots); no per-asset fetches.
  const versionResults = await Promise.allSettled(
    experiments.map(async (experiment) => {
      const { workbookId, workbookVersionId } = experiment;
      if (!workbookId || !workbookVersionId) {
        throw new MissingWorkbookVersionError(
          `Experiment ${experiment.id} has no workbook version`,
        );
      }
      await queryClient.fetchQuery(
        orpc.workbooks.getWorkbookVersion.queryOptions({
          input: { id: workbookId, versionId: workbookVersionId },
          // Immutable pinned version: reuse the cache rather than refetch.
          staleTime: Infinity,
          meta: { suppressToast: true },
        }),
      );
    }),
  );

  const failures = versionResults.filter(
    (r): r is PromiseRejectedResult => r.status === "rejected",
  );
  if (failures.length > 0) {
    log.warn("workbook version(s) failed to cache", {
      failures: failures.length,
      total: experiments.length,
      reasons: failures.map((r) => r.reason?.message ?? String(r.reason)),
    });
  }

  log.info("cached", {
    experiments_cached: experiments.length - failures.length,
    experiments_total: experiments.length,
  });

  return [...failures.map((r) => r.reason), ...(await profileErrors)];
}
