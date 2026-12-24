import type { InfiniteData, Query, QueryClient, QueryKey } from "@tanstack/react-query";
import { notifyManager } from "@tanstack/react-query";
import type {
  MeasurementCounts,
  MeasurementListRow,
  MeasurementStatus,
  MeasurementsCursor,
} from "~/shared/db/measurements-storage";

import type { SettledItem } from "./outbox";

// Single source for the Recent Measurements react-query cache: the keys
// that exist, and the surgical patcher that applies a burst of Outbox
// settles to them. The SettledItem already carries the terminal status, so a
// settle needs no DB read, except for a row that no page holds.

export type MeasurementFilter = "all" | "synced" | "unsynced";

// List rows surfaced to the UI. Carries `key` (= id) for FlashList +
// React reconciliation; shape matches what `useAllMeasurements` returns.
export type MeasurementItem = MeasurementListRow & { key: string };

/**
 * One loaded page. Where the next one starts is fixed when the page is read:
 * a settle changes the status of its rows or takes them out, and neither the
 * last row nor the number of rows then says where the page ended.
 */
export interface MeasurementPage<Next = MeasurementsCursor | number> {
  rows: MeasurementItem[];
  next: Next | undefined;
}

export const queryKeys = {
  root: ["measurements"] as const,
  list: (filter: MeasurementFilter) => ["measurements", "list", filter] as const,
  experimentList: (experimentId: string) => ["measurements", "list", "all", experimentId] as const,
  listAll: ["measurements", "list"] as const,
  counts: ["measurements", "counts"] as const,
  top: (n: number) => ["measurements", "top", n] as const,
  topAll: ["measurements", "top"] as const,
  // Under "top", so a settle patches it as the same flat list of all statuses.
  day: (from: string, to: string) => ["measurements", "top", "day", from, to] as const,
  experimentActivity: ["measurements", "experiment-activity"] as const,
} as const;

export function statusesForFilter(filter: MeasurementFilter): MeasurementStatus[] {
  if (filter === "synced") return ["successful"];
  if (filter === "unsynced") return ["failed", "pending"];
  return [...LIST_ORDER];
}

/** How Recent orders its groups: what needs a person first. */
const LIST_ORDER = ["failed", "pending", "successful"] as const;

/** What a settle changes on a cached row. */
interface SettlePatch {
  status: MeasurementStatus;
  failureReason: string | null;
}

// A row that fails twice keeps its status and changes only its reason, so the
// status alone is not enough to decide whether the cache needs rewriting.
function changes(row: MeasurementItem, patch: SettlePatch): boolean {
  return row.status !== patch.status || row.failureReason !== patch.failureReason;
}

// Apply a burst of Outbox settles to every measurement-list cache entry
// in one shot. notifyManager.batch collapses all setQueryData mutations
// below into a single subscriber notification so N settles cost ~1
// re-render. A query in error is left alone: setQueryData would turn it into a
// success that nobody read.
export function applySettledPatchBatch(
  queryClient: QueryClient,
  items: readonly SettledItem[],
): void {
  if (items.length === 0) return;
  const updates = new Map<string, SettlePatch>();
  for (const item of items) {
    updates.set(item.id, { status: item.status, failureReason: item.reason ?? null });
  }

  const previous = cachedStatuses(queryClient, updates);
  const outdated = listsMissingAFailure(queryClient, updates);
  const isCountable = Array.from(updates.keys()).every((id) => previous.has(id));

  notifyManager.batch(() => {
    for (const query of patchable(queryClient, queryKeys.listAll)) {
      queryClient.setQueryData<InfiniteData<MeasurementPage>>(query.queryKey, (old) =>
        patchPagesBulk(old, query.queryKey, updates),
      );
    }

    // Home preview ("top N") — a flat, all-statuses, capped list (not an
    // infinite query). A settle only flips a row's status in place;
    // recency-based membership/order don't change here, so no row is added
    // or removed. Without this patch the home card keeps showing "queued"
    // until a refetch (navigating to Recent / reloading the app). See OJD-1470.
    for (const query of patchable(queryClient, queryKeys.topAll)) {
      queryClient.setQueryData<MeasurementItem[]>(query.queryKey, (old) =>
        patchFlatBulk(old, updates),
      );
    }

    // Counts: apply the net delta of all settles in one update. A row no list
    // holds can have been waiting or failed, so then they are read again.
    for (const query of isCountable ? patchable(queryClient, queryKeys.counts) : []) {
      queryClient.setQueryData<MeasurementCounts>(query.queryKey, (old) =>
        patchCounts(old, updates, previous),
      );
    }
  });

  if (!isCountable) {
    outdated.push(...queryClient.getQueryCache().findAll({ queryKey: queryKeys.counts }));
  }
  for (const query of outdated) void refresh(queryClient, query);
}

function patchable(queryClient: QueryClient, queryKey: QueryKey): Query[] {
  return queryClient
    .getQueryCache()
    .findAll({ queryKey, predicate: ({ state }) => state.status !== "error" });
}

/**
 * Failed rows come first, so one that fails before its page is loaded moves in
 * front of the place where loading goes on, and no later page brings it.
 */
function listsMissingAFailure(
  queryClient: QueryClient,
  updates: Map<string, SettlePatch>,
): Query[] {
  const failed = Array.from(updates).flatMap(([id, { status }]) =>
    status === "failed" ? [id] : [],
  );
  if (failed.length === 0) return [];
  return (["all", "unsynced"] as const).flatMap((filter) => {
    const query = queryClient
      .getQueryCache()
      .find<InfiniteData<MeasurementPage>>({ queryKey: queryKeys.list(filter) });
    if (!query) return [];
    const loaded = new Set(query.state.data?.pages.flatMap((page) => page.rows.map((r) => r.key)));
    // A read under way can have started before the failure was stored.
    const isReading = query.state.fetchStatus === "fetching";
    return isReading || failed.some((id) => !loaded.has(id)) ? [query as unknown as Query] : [];
  });
}

/** After a read under way, because cancelling that would drop a page being loaded. */
async function refresh(queryClient: QueryClient, { promise, queryKey }: Query): Promise<void> {
  await promise?.catch(() => undefined);
  await queryClient.invalidateQueries({ queryKey, exact: true });
}

function patchCounts(
  old: MeasurementCounts | undefined,
  updates: Map<string, SettlePatch>,
  previous: Map<string, MeasurementStatus>,
): MeasurementCounts | undefined {
  if (!old) return old;
  const next = { ...old };
  for (const [id, { status }] of Array.from(updates.entries())) {
    const from = previous.get(id);
    if (!from || from === status || next[from] === 0) continue;
    next[from]--;
    next[status]++;
  }
  const unchanged =
    next.pending === old.pending &&
    next.failed === old.failed &&
    next.successful === old.successful;
  return unchanged ? old : next;
}

function cachedStatuses(
  queryClient: QueryClient,
  updates: Map<string, SettlePatch>,
): Map<string, MeasurementStatus> {
  const out = new Map<string, MeasurementStatus>();
  for (const { queryKey } of patchable(queryClient, queryKeys.listAll)) {
    const data = queryClient.getQueryData<InfiniteData<MeasurementPage>>(queryKey);
    for (const page of data?.pages ?? []) {
      for (const row of page.rows) if (updates.has(row.key)) out.set(row.key, row.status);
    }
  }
  return out;
}

// Flat-list variant for the home "top N" cache: update each row's status in
// place. The top list uses the "all" filter (every status is allowed), so a
// settle never removes a row — only flips its status. Returns the same array
// reference when nothing changed so subscribers don't re-render needlessly.
function patchFlatBulk(
  old: MeasurementItem[] | undefined,
  updates: Map<string, SettlePatch>,
): MeasurementItem[] | undefined {
  if (!old) return old;
  let next: MeasurementItem[] | null = null;
  for (let i = 0; i < old.length; i++) {
    const row = old[i];
    const patch = updates.get(row.key);
    if (patch === undefined || !changes(row, patch)) continue;
    next = next ?? old.slice();
    next[i] = { ...next[i], ...patch };
  }
  return next ?? old;
}

function patchPagesBulk(
  old: InfiniteData<MeasurementPage> | undefined,
  queryKey: readonly unknown[],
  updates: Map<string, SettlePatch>,
): InfiniteData<MeasurementPage> | undefined {
  if (!old) return old;
  const filter = (queryKey[2] as MeasurementFilter) ?? "all";
  const allowed = statusesForFilter(filter);
  let touched = false;
  const pages = old.pages.map((page) => {
    let next: MeasurementItem[] | null = null;
    for (const row of page.rows) {
      const patch = updates.get(row.key);
      if (patch === undefined) continue;
      if (!allowed.includes(patch.status)) {
        next = next ?? page.rows.slice();
        const idx = next.findIndex((r) => r.key === row.key);
        if (idx >= 0) next.splice(idx, 1);
      } else if (changes(row, patch)) {
        next = next ?? page.rows.slice();
        const idx = next.findIndex((r) => r.key === row.key);
        if (idx >= 0) next[idx] = { ...next[idx], ...patch };
      }
    }
    if (next === null) return page;
    touched = true;
    return { ...page, rows: next };
  });
  if (!touched) return old;
  return { ...old, pages };
}
