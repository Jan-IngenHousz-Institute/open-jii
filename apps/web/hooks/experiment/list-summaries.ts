const SUMMARY_PAGE_SIZE = 1000;

interface SummaryPage {
  limit: number;
  offset: number;
  afterId?: string;
}

// Lists sort locally across every page. Ignore duplicates if a concurrent edit
// shifts a boundary, and stop if a server ever repeats a full page.
export async function collectSummaries<T extends { id: string }>(
  loadPage: (page: SummaryPage) => Promise<T[]>,
): Promise<T[]> {
  const rows = new Map<string, T>();
  let afterId: string | undefined;
  for (let offset = 0; ; offset += SUMMARY_PAGE_SIZE) {
    const page = await loadPage({ limit: SUMMARY_PAGE_SIZE, offset, afterId });
    const previousSize = rows.size;
    for (const row of page) rows.set(row.id, row);
    if (page.length !== SUMMARY_PAGE_SIZE || rows.size === previousSize) return [...rows.values()];
    afterId = page[page.length - 1].id;
  }
}
