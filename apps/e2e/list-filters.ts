import { expect, test } from "./fixtures.ts";
import {
  dismissCookieBanner,
  expectSearchSurvivesReopen,
  locale,
  waitForListBrowse,
} from "./helpers.ts";

interface FilteredList {
  view: "experiment" | "protocol" | "macro" | "workbook" | "organization";
  filters: Record<string, string>;
}

export function testSharedFilters({
  view,
  filters,
  chips,
  shown,
  hidden,
}: FilteredList & { chips: string[]; shown: string; hidden?: string }) {
  test("a shared filtered link opens the filtered list and clears back to all", async ({
    page,
  }) => {
    const filtered = waitForListBrowse(page, view, filters);
    await page.goto(`/${locale}/platform/${view}s?${new URLSearchParams(filters)}`);
    await dismissCookieBanner(page);
    await filtered;

    const row = (name: string) => page.getByRole("link", { name, exact: true }).first();
    for (const name of chips) await expect(page.getByRole("group", { name })).toBeVisible();
    await expect(row(shown)).toBeVisible();
    if (hidden) await expect(row(hidden)).toHaveCount(0);

    const keys = Object.keys(filters);
    const cleared = waitForListBrowse(
      page,
      view,
      Object.fromEntries(keys.map((key) => [key, null])),
    );
    const clear = page.getByRole("button", { name: "Clear filters" });
    await clear.click();
    await cleared;
    await expect(page).toHaveURL((url) => keys.every((key) => !url.searchParams.has(key)));
    await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
    await expect(clear).toHaveCount(0);
    if (hidden) {
      await expect(row(shown)).toBeVisible();
      await expect(row(hidden)).toBeVisible();
    }
  });
}

export function testSearchAndClear({
  view,
  filters,
  term,
  matchingName,
  excludedName,
  archived = false,
}: FilteredList & {
  term: string;
  matchingName: string;
  excludedName: string;
  archived?: boolean;
}) {
  const section = archived ? "experiments-archive" : `${view}s`;
  test(`${section} search survives reload and a shared link with filters and sort`, async ({
    page,
  }) => {
    const sort = JSON.stringify([{ field: "name", direction: "asc" }]);
    const params = new URLSearchParams({ ...filters, sort });
    const legacy: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "GET" && new URL(request.url()).pathname === `/api/v1/${view}s`) {
        legacy.push(request.url());
      }
    });
    await page.goto(`/${locale}/platform/${section}?${params}`);
    await dismissCookieBanner(page);
    const excluded = page.getByRole("link", { name: excludedName, exact: true });
    await expect(excluded.first()).toBeVisible();
    const placeholder = view === "organization" ? "Search organizations…" : `Search ${view}s...`;
    const search = page.getByPlaceholder(placeholder, { exact: true });
    await search.fill(term);
    await expect(page).toHaveURL((url) => url.searchParams.get("q") === term);
    await expect(excluded).toHaveCount(0);
    await expectSearchSurvivesReopen(page, {
      search,
      term,
      matchingName,
      excludedName,
      // In the archive the private badge can collapse the link to zero width.
      visible: archived ? "row" : "link",
    });

    // Reopening the link gave this document a fresh cache. Clearing must now
    // fetch the first page with the original sort and filters and no keyword.
    const browse = waitForListBrowse(page, view, filters);
    await search.clear();
    const request = new URL((await browse).url()).searchParams;
    expect(request.get("sort[0][field]")).toBe("name");
    expect(request.get("sort[0][direction]")).toBe("asc");
    expect(request.get("page")).toBe(view === "organization" ? null : "1");
    await expect(page).toHaveURL((url) => !url.searchParams.has("q"));
    const current = new URL(page.url()).searchParams;
    for (const [key, value] of params) expect(current.get(key)).toBe(value);
    await expect(excluded.first()).toBeVisible();
    expect(legacy).toEqual([]);
  });
}
