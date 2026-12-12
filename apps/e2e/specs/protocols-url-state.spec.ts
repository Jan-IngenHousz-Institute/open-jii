import type { Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import postgres from "postgres";

import { expect, test } from "../fixtures.ts";
import {
  assertSafeFixtureDatabase,
  databaseUrl,
  dismissCookieBanner,
  expectSearchSurvivesReopen,
  locale,
  seedEmail,
} from "../helpers.ts";

test.setTimeout(60_000);

const listPath = `/${locale}/platform/protocols`;
const protocolListUrl = /\/api\/v1\/protocols(?:\?|$)/;
function protocolSearch(url: string) {
  const { pathname, searchParams } = new URL(url);
  return pathname === "/api/v1/search" && searchParams.get("view") === "protocol";
}
const rowName = "[Seed] Ambient Light & Temperature";
const partialTerm = "Ambient Light";
const excludedName = "[Seed] Soil Moisture Probe";

function arrayParam(url: string, key: string): string[] {
  const params = new URL(url).searchParams;
  return [...params.keys()]
    .filter((name) => name.startsWith(`${key}[`))
    .map((name) => params.get(name) ?? "");
}

// Rows added only for "a valid non-default page" below, created and removed inside that single
// test so every other test in this file keeps seeing just the fixture data it was written against.
const OVERFLOW_PREFIX = "[Zzz Fixture] Overflow";
const OVERFLOW_COUNT = 25;

async function withFixtureDb<T>(run: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  assertSafeFixtureDatabase();
  const sql = postgres(databaseUrl, { connect_timeout: 2, idle_timeout: 1, max: 1 });
  try {
    return await run(sql);
  } finally {
    await sql.end({ timeout: 1 });
  }
}

/**
 * 25 extra multispeq protocols named with a per-run token, so searching the token yields 25 rows:
 * a genuine, unclamped page 2. Protocol names are globally unique, so the token keeps parallel runs
 * and rows left by an interrupted run from colliding. Inserted in one transaction and removed by
 * id, so a failed setup leaves nothing behind and the teardown touches only this run's rows.
 */
async function insertOverflowProtocols(token: string): Promise<string[]> {
  return withFixtureDb(async (sql) => {
    const rows = await sql<{ organizationId: string | null; createdBy: string }[]>`
      select p.organization_id as "organizationId", p.created_by as "createdBy"
      from protocols p
      join users u on u.id = p.created_by
      where u.email = ${seedEmail} and p.name = '[Seed] Chlorophyll Fluorescence v1'
      limit 1
    `;
    const source = rows.at(0);
    if (!source) throw new Error("Seed protocol fixture not found; cannot anchor overflow rows");
    return sql.begin(async (tx) => {
      const ids: string[] = [];
      for (let index = 1; index <= OVERFLOW_COUNT; index += 1) {
        const name = `${OVERFLOW_PREFIX} ${token} ${String(index).padStart(2, "0")}`;
        const [row] = await tx<[{ id: string }]>`
          insert into protocols (name, family, code, created_by, organization_id)
          values (
            ${name},
            'multispeq',
            ${tx.json([{ _protocol_set: [{ label: "Overflow" }] }])},
            ${source.createdBy},
            ${source.organizationId}
          )
          returning id
        `;
        ids.push(row.id);
      }
      return ids;
    });
  });
}

async function removeOverflowProtocols(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await withFixtureDb(async (sql) => {
    await sql`delete from protocols where id in ${sql(ids)}`;
  });
}

interface TraceEntry {
  event: string;
  url: string;
  at: number;
  historyLength?: number;
  scrollY?: number;
}

const traces = new WeakMap<Page, TraceEntry[]>();

/**
 * Explicit snapshot, independent of Playwright's own navigation detection: a shallow URL write
 * (plain `history.replaceState`, as B and C may use) does not reliably raise `framenavigated`,
 * so the evidence for those writes has to be taken deliberately at each step instead.
 */
async function checkpoint(page: Page, label: string): Promise<void> {
  const [historyLength, scrollY] = await Promise.all([
    page.evaluate(() => history.length),
    page.evaluate(() => window.scrollY),
  ]);
  traces.get(page)?.push({
    event: `checkpoint:${label}`,
    url: page.url(),
    at: Date.now(),
    historyLength,
    scrollY,
  });
}

test.beforeEach(({ page }) => {
  const entries: TraceEntry[] = [];
  traces.set(page, entries);
  page.on("request", (request) => {
    if (request.headers().rsc) {
      entries.push({ event: "rsc-request", url: request.url(), at: Date.now() });
    } else if (protocolListUrl.test(request.url()) || protocolSearch(request.url())) {
      entries.push({ event: "api-request", url: request.url(), at: Date.now() });
    }
  });
  page.on("response", (response) => {
    if (response.request().headers().rsc) {
      entries.push({ event: "rsc-response", url: response.url(), at: Date.now() });
    } else if (protocolListUrl.test(response.url()) || protocolSearch(response.url())) {
      entries.push({ event: "api-response", url: response.url(), at: Date.now() });
    }
  });
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame())
      entries.push({ event: "url", url: frame.url(), at: Date.now() });
  });
});
test.afterEach(async ({ page }, info) => {
  const path = info.outputPath("navigation-trace.json");
  await writeFile(path, JSON.stringify(traces.get(page), null, 2));
  await info.attach("navigation-ordering", { path, contentType: "application/json" });
});

async function openList(page: Page, suffix = "") {
  await page.goto(`${listPath}${suffix}`);
  await dismissCookieBanner(page);
  await expect(page.getByRole("link", { name: rowName }).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await checkpoint(page, "list-loaded");
  return page.getByRole("textbox", { name: /search/i });
}

async function freeze(page: Page) {
  const start = new Date();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1_000));
}

test("comma-delimited family and visibility filters combine with a two-column sort to order real rows", async ({
  page,
}) => {
  const sort = JSON.stringify([
    { field: "family", direction: "asc" },
    { field: "name", direction: "asc" },
  ]);
  const href =
    `${listPath}?family=ambyte,multispeq&visibility=public,private` +
    `&sort=${encodeURIComponent(sort)}&focus=search#list`;
  await page.goto(href);
  await dismissCookieBanner(page);
  await checkpoint(page, "shared-link-loaded");

  // Chip order follows the filter's declared option order (MultispeQ before Ambyte, Private
  // before Public), not the order the values appeared in the URL.
  await expect(page.getByRole("group", { name: "Family is MultispeQ" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Family is Ambyte" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Visibility is Private" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Visibility is Public" })).toBeVisible();

  const rows = page.getByRole("row").filter({ has: page.getByRole("link") });
  await expect(rows.first().getByRole("link").first()).toHaveText(rowName);
  await expect(rows.nth(1).getByRole("link").first()).toHaveText(
    "[Seed] Canopy Temperature Monitor",
  );

  const current = new URL(page.url());
  expect(current.search.includes("family=ambyte,multispeq")).toBe(true);
  expect(current.search.includes("visibility=public,private")).toBe(true);
  expect(current.searchParams.get("sort")).toBe(sort);
  expect(current.searchParams.get("focus")).toBe("search");
  expect(current.hash).toBe("#list");
});

test("an old link with spaces, punctuation, ampersand and Unicode in the search decodes alongside filters and sort", async ({
  page,
}) => {
  const sort = JSON.stringify([{ field: "name", direction: "asc" }]);
  const term = " Light + & , 植物 ";
  const href =
    `${listPath}?family=ambyte,multispeq&visibility=public` +
    `&sort=${encodeURIComponent(sort)}&q=${encodeURIComponent(term)}&focus=search#list`;
  await page.goto(href);
  await dismissCookieBanner(page);
  await checkpoint(page, "shared-link-loaded");

  await expect(page.getByRole("textbox", { name: /search/i })).toHaveValue(term);
  await expect(page.getByRole("group", { name: "Family is MultispeQ" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Family is Ambyte" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Visibility is Public" })).toBeVisible();

  const current = new URL(page.url());
  expect(current.searchParams.get("q")).toBe(term);
  expect(current.search.includes("family=ambyte,multispeq")).toBe(true);
  expect(current.searchParams.get("sort")).toBe(sort);
  expect(current.searchParams.get("focus")).toBe("search");
  expect(current.hash).toBe("#list");
});

test("a valid non-default page reaches the API and renders its own rows", async ({ page }) => {
  const token = randomUUID().slice(0, 8);
  let overflowIds: string[] = [];
  try {
    overflowIds = await insertOverflowProtocols(token);
    const sort = JSON.stringify([{ field: "name", direction: "asc" }]);
    const response = page.waitForResponse(
      (candidate) =>
        protocolSearch(candidate.url()) &&
        new URL(candidate.url()).searchParams.get("query") === token &&
        new URL(candidate.url()).searchParams.get("page") === "2",
    );
    await page.goto(
      `${listPath}?family=multispeq&q=${token}&sort=${encodeURIComponent(sort)}&page=2`,
    );
    await dismissCookieBanner(page);
    await response;
    await checkpoint(page, "page-2-loaded");

    // Page size is 20; the token matches only this run's 25 rows, sorted by name asc, so
    // 01-20 sit on page 1 and 21-25 on page 2.
    await expect(
      page.getByRole("link", { name: `${OVERFLOW_PREFIX} ${token} 21`, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: `${OVERFLOW_PREFIX} ${token} 20`, exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^\[Seed\]/ })).toHaveCount(0);
    const current = new URL(page.url());
    expect(current.searchParams.get("page")).toBe("2");
    expect(current.searchParams.get("q")).toBe(token);
  } finally {
    await removeOverflowProtocols(overflowIds);
  }
});

test("rapid tick, tick, untick leaves only the first option in the picker, URL and query", async ({
  page,
}) => {
  await openList(page);
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Family" }).click();
  const values = page.getByRole("listbox", { name: "Family" });
  const traceStart = traces.get(page)?.length ?? 0;
  // Armed before the first tick, so it captures the actual request that one query produces.
  const firstTick = page.waitForResponse(
    (candidate) =>
      protocolListUrl.test(candidate.url()) &&
      arrayParam(candidate.url(), "family").join() === "multispeq",
  );
  await values.getByRole("option", { name: "MultispeQ" }).click();
  const firstRequest = await firstTick;
  // The untick returns to the same query key the first tick already fetched, so TanStack Query
  // answers from cache without a further request: the network evidence for the settled state is
  // this first response, and the picker/URL below are what prove the untick actually landed.
  await values.getByRole("option", { name: "Ambyte" }).click();
  await values.getByRole("option", { name: "Ambyte" }).click();
  await checkpoint(page, "filter-settled");

  await expect(values.getByRole("option", { name: "MultispeQ" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(values.getByRole("option", { name: "Ambyte" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  await expect(page.getByRole("group", { name: "Family is MultispeQ" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Family is Ambyte" })).toHaveCount(0);
  await expect(page).toHaveURL((url) => url.searchParams.get("family") === "multispeq");
  expect(arrayParam(firstRequest.url(), "family")).toEqual(["multispeq"]);
  // Filter edits write the URL in the browser only, so the list route is never re-rendered.
  const listRscRequests = (traces.get(page) ?? [])
    .slice(traceStart)
    .filter((entry) => entry.event === "rsc-request" && new URL(entry.url).pathname === listPath);
  expect(listRscRequests).toEqual([]);
});

test("ticking a filter flushes a pending search term", async ({ page }) => {
  const search = await openList(page);
  await freeze(page);
  await search.fill(partialTerm);
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);
  await checkpoint(page, "draft-pending");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Family" }).click();
  await page
    .getByRole("listbox", { name: "Family" })
    .getByRole("option", { name: "MultispeQ" })
    .click();
  await page.clock.resume();
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get("q") === partialTerm && url.searchParams.get("family") === "multispeq",
  );
  await checkpoint(page, "filter-flushed-search");
});

test("sort flushes pending search and preserves unowned params and hash", async ({ page }) => {
  const search = await openList(page, "?focus=search#list");
  const historyLength = await page.evaluate(() => history.length);
  const scrollY = await page.evaluate(() => window.scrollY);
  await freeze(page);
  const term = " Wheat + & , 植物 ";
  await search.fill(term);
  await checkpoint(page, "draft-pending");
  await page.getByRole("button", { name: /^Name:/i }).click({ force: true });
  await page.clock.resume();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("q") === term && !!url.searchParams.get("sort"),
  );
  await checkpoint(page, "sort-flushed-search");
  expect(new URL(page.url()).searchParams.get("focus")).toBe("search");
  expect(new URL(page.url()).hash).toBe("#list");
  await search.fill("");
  await expect(page).toHaveURL(
    (url) => !url.searchParams.has("q") && !!url.searchParams.get("sort"),
  );
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  await checkpoint(page, "search-cleared");
});

test("a shift-click adds a second sort column encoded in the URL", async ({ page }) => {
  await openList(page);
  await page.getByRole("button", { name: /^Name:/i }).click({ force: true });
  await expect(page).toHaveURL((url) => url.searchParams.get("sort") !== null);
  await checkpoint(page, "primary-sort");
  // zProtocolSort allows up to two unique fields from {name, family, macros, updated, activity};
  // family is explicitly in that allowlist, so this is a contract-valid secondary sort.
  await page
    .getByRole("button", { name: /^Family:/i })
    .click({ force: true, modifiers: ["Shift"] });
  await expect(page).toHaveURL((url) => {
    const sort = url.searchParams.get("sort");
    if (!sort) return false;
    const parsed = JSON.parse(sort) as { field: string }[];
    return parsed.length === 2 && parsed[0]?.field === "name" && parsed[1]?.field === "family";
  });
  await checkpoint(page, "secondary-sort");
});

test("typing then following a row before 300 ms preserves the source entry", async ({ page }) => {
  const search = await openList(page);
  const row = page.getByRole("link", { name: rowName }).first();
  const destination = await row.getAttribute("href");
  const historyLength = await page.evaluate(() => history.length);
  await freeze(page);
  await search.fill(partialTerm);
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);
  await checkpoint(page, "draft-pending");
  await row.click({ force: true });
  await page.clock.runFor(400);
  await page.clock.resume();
  await expect(page).toHaveURL(
    (url) => url.pathname === destination && !url.searchParams.has("q"),
    { timeout: 20_000 },
  );
  await checkpoint(page, "departed");
  await page.goBack();
  await expect(page).toHaveURL(
    (url) => url.pathname === listPath && url.searchParams.get("q") === partialTerm,
  );
  await expect(search).toHaveValue(partialTerm);
  await expect(page.getByRole("link", { name: rowName }).first()).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);
  await checkpoint(page, "back");
  await page.goForward();
  await expect(page).toHaveURL(
    (url) => url.pathname === destination && !url.searchParams.has("q"),
    { timeout: 20_000 },
  );
  await checkpoint(page, "forward");
});

test("a later edit during the search debounce supersedes the earlier pending term before departure", async ({
  page,
}) => {
  // This exercises debounce cancellation, not a network race: nothing is held or intercepted,
  // so it holds the same way whether the writer ever issues a request for the shallow edit or not.
  const search = await openList(page);
  const row = page.getByRole("link", { name: rowName }).first();
  const destination = await row.getAttribute("href");
  await freeze(page);
  await search.fill("Ambient");
  await page.clock.runFor(250);
  await checkpoint(page, "earlier-term-still-pending");
  await search.fill(partialTerm);
  await checkpoint(page, "later-term-pending");
  await row.click({ force: true });
  await page.clock.runFor(400);
  await page.clock.resume();
  await expect(page).toHaveURL(
    (url) => url.pathname === destination && !url.searchParams.has("q"),
    { timeout: 20_000 },
  );
  await checkpoint(page, "departed");
  await page.goBack();
  await expect(page).toHaveURL(
    (url) => url.pathname === listPath && url.searchParams.get("q") === partialTerm,
  );
  await expect(search).toHaveValue(partialTerm);
});

test("reloading after the search commits restores the entire term", async ({ page }) => {
  const search = await openList(page);
  await freeze(page);
  await search.fill(partialTerm);
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);
  await page.clock.runFor(300);
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === partialTerm);
  await checkpoint(page, "committed");
  await page.reload();
  await page.clock.resume();
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === partialTerm);
  await expect(search).toHaveValue(partialTerm);
  await expect(page.getByRole("link", { name: rowName }).first()).toBeVisible();
  await checkpoint(page, "reloaded");
});

test("search survives reload and a shared link", async ({ page }) => {
  const search = await openList(page);
  await search.fill(partialTerm);
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === partialTerm);
  await expectSearchSurvivesReopen(page, {
    search,
    term: partialTerm,
    matchingName: rowName,
    excludedName,
  });
});

test("Back cancels a draft and Forward restores the last committed term", async ({ page }) => {
  await page.goto(`/${locale}/platform`);
  await dismissCookieBanner(page);
  // Protocols lives inside the sidebar's collapsed "Library" group outside any library route.
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("link", { name: "Protocols", exact: true }).first().click();
  const search = page.getByRole("textbox", { name: /search/i });
  await expect(search).toBeVisible();
  await page.waitForLoadState("networkidle");
  await search.fill("Ambient");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Ambient");
  await freeze(page);
  await search.fill(partialTerm);
  await checkpoint(page, "draft-pending");
  await page.goBack();
  await page.clock.runFor(400);
  await page.clock.resume();
  await expect(page).toHaveURL((url) => url.pathname === `/${locale}/platform` && !url.search);
  await checkpoint(page, "back-cancelled-draft");
  await page.goForward();
  await expect(page).toHaveURL(
    (url) => url.pathname === listPath && url.searchParams.get("q") === "Ambient",
  );
  await expect(search).toHaveValue("Ambient");
  await checkpoint(page, "forward-restored-committed");
});

for (const exit of ["row", "sidebar", "shortcut", "palette"] as const) {
  test(`${exit} navigation flushes the draft before leaving`, async ({ page }) => {
    const search = await openList(page);
    const row = page.getByRole("link", { name: rowName }).first();
    const destination =
      exit === "row" ? await row.getAttribute("href") : `/${locale}/platform/macros`;
    await freeze(page);
    await search.fill(partialTerm);
    await checkpoint(page, "draft-pending");
    if (exit === "row") {
      await page
        .getByRole("row")
        .filter({ has: row })
        .getByRole("cell")
        .nth(1)
        .click({ force: true });
    } else if (exit === "sidebar") {
      await page.getByRole("link", { name: "Macros", exact: true }).first().click({ force: true });
    } else if (exit === "shortcut") {
      await search.blur();
      await page.keyboard.press("g");
      await page.keyboard.press("m");
    } else {
      await page.getByRole("button", { name: "Open command palette" }).click({ force: true });
      await page.getByRole("option", { name: /^Macros/ }).click({ force: true });
    }
    await page.clock.runFor(400);
    await page.clock.resume();
    await expect(page).toHaveURL(
      (url) => url.pathname === destination && !url.searchParams.has("q"),
      { timeout: 20_000 },
    );
    await checkpoint(page, "departed");
    await page.goBack();
    await expect(page).toHaveURL(
      (url) => url.pathname === listPath && url.searchParams.get("q") === partialTerm,
    );
    await expect(search).toHaveValue(partialTerm);
    await checkpoint(page, "back");
  });
}

for (const exit of ["sidebar", "palette"] as const) {
  test(`a same-list ${exit} navigation keeps the flushed source and resets the destination`, async ({
    page,
  }) => {
    const search = await openList(page);
    await freeze(page);
    await search.fill(partialTerm);
    await checkpoint(page, "draft-pending");
    if (exit === "sidebar") {
      await page
        .locator('a[href="' + listPath + '"]')
        .filter({ hasText: "Protocols" })
        .first()
        .click({ force: true });
    } else {
      await page.getByRole("button", { name: "Open command palette" }).click({ force: true });
      await page.getByRole("option", { name: /^Protocols/ }).click({ force: true });
    }
    await page.clock.runFor(400);
    await page.clock.resume();
    await expect(page).toHaveURL((url) => url.pathname === listPath && !url.searchParams.has("q"));
    await expect(search).toHaveValue("");
    await checkpoint(page, "reset-destination");
    await page.goBack();
    await expect(page).toHaveURL(
      (url) => url.pathname === listPath && url.searchParams.get("q") === partialTerm,
    );
    await expect(search).toHaveValue(partialTerm);
    await checkpoint(page, "back");
  });
}
