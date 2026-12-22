import { parseApiError } from "@/util/apiError";

import { STALE_LIST_CURSOR } from "@repo/api/shared/errors";

const SUMMARY_PAGE_SIZE = 1000;

interface SummaryPage {
  limit: number;
  afterId?: string;
}

// The collector handles a stale cursor itself. Don't multiply its restart
// budget by the query client's normal three retries.
export function retrySummaryQuery(failureCount: number, error: unknown) {
  return failureCount < 3 && parseApiError(error)?.code !== STALE_LIST_CURSOR;
}

export async function collectSummaries<T extends { id: string }>(
  loadPage: (page: SummaryPage) => Promise<T[]>,
): Promise<T[]> {
  const rows = new Map<string, T>();
  let afterId: string | undefined;
  let restarted = false;
  for (;;) {
    let page: T[];
    try {
      page = await loadPage({ limit: SUMMARY_PAGE_SIZE, afterId });
    } catch (error) {
      // The server can advance past unreadable rows within the first page.
      if (restarted || parseApiError(error)?.code !== STALE_LIST_CURSOR) throw error;
      restarted = true;
      rows.clear();
      afterId = undefined;
      continue;
    }
    const previousSize = rows.size;
    for (const row of page) rows.set(row.id, row);
    if (page.length !== SUMMARY_PAGE_SIZE || rows.size === previousSize) return [...rows.values()];
    afterId = page[page.length - 1].id;
  }
}
