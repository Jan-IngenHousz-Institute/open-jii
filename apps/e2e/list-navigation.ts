import type { Page, Request } from "@playwright/test";
import { writeFile } from "node:fs/promises";

import { expect, test } from "./fixtures.ts";
import { dismissCookieBanner, locale } from "./helpers.ts";

export async function freeze(page: Page) {
  const start = new Date();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1_000));
}

interface TraceEntry {
  event: string;
  url: string;
  at: number;
  historyLength?: number;
  scrollY?: number;
}

const routes = {
  experiment: { name: "Experiments", next: "Workbooks", shortcut: "w" },
  protocol: { name: "Protocols", next: "Macros", shortcut: "m" },
};

export function testListNavigation(view: keyof typeof routes, rowName: string, term: string) {
  const { name, next, shortcut } = routes[view];
  const listPath = `/${locale}/platform/${view}s`;
  const traces = new WeakMap<Page, TraceEntry[]>();

  // Shallow history writes do not always fire a frame navigation event.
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

    function record(event: string, request: Request) {
      const url = request.url();
      const { pathname, searchParams } = new URL(url);
      if (request.headers().rsc) {
        entries.push({ event: `rsc-${event}`, url, at: Date.now() });
      } else if (
        pathname === `/api/v1/${view}s` ||
        (pathname === "/api/v1/search" && searchParams.get("view") === view)
      ) {
        entries.push({ event: `api-${event}`, url, at: Date.now() });
      }
    }
    page.on("request", (request) => record("request", request));
    page.on("response", (response) => record("response", response.request()));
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

  const exits = ["row", "sidebar", "shortcut", "palette"];
  if (view === "experiment") exits.push("header");
  for (const exit of exits) {
    test(`leaving ${name} via ${exit} saves the draft`, async ({ page }) => {
      const search = await openList(page);
      const row = page.getByRole("link", { name: rowName }).first();
      const destination =
        exit === "row"
          ? await row.getAttribute("href")
          : `/${locale}/platform/${exit === "header" ? "experiments-archive" : next.toLowerCase()}`;
      await freeze(page);
      await search.fill(term);
      await checkpoint(page, "draft-pending");
      if (exit === "row") {
        await page
          .getByRole("row")
          .filter({ has: row })
          .getByRole("cell")
          .nth(1)
          .click({ force: true });
      } else if (exit === "sidebar") {
        await page.getByRole("link", { name: next, exact: true }).first().click({ force: true });
      } else if (exit === "header") {
        await page
          .locator("header")
          .getByRole("link", { name: /archiv/i })
          .click({ force: true });
      } else if (exit === "shortcut") {
        await search.blur();
        await page.keyboard.press("g");
        await page.keyboard.press(shortcut);
      } else {
        await page.getByRole("button", { name: "Open command palette" }).click({ force: true });
        await page.getByRole("option", { name: new RegExp(`^${next}`) }).click({ force: true });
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
        (url) => url.pathname === listPath && url.searchParams.get("q") === term,
      );
      await expect(search).toHaveValue(term);
      await checkpoint(page, "back");
    });
  }

  // The header link is specific to Experiments. Exercise the other ways of
  // reopening a list once, on Protocols in the sidebar's Library group.
  for (const exit of view === "experiment" ? ["header"] : ["sidebar", "palette"]) {
    test(`following the ${name} ${exit} link resets the list and keeps the source in history`, async ({
      page,
    }) => {
      const search = await openList(page);
      await freeze(page);
      await search.fill(term);
      await checkpoint(page, "draft-pending");
      if (exit === "header") {
        await page
          .locator("header")
          .getByRole("link", { name, exact: true })
          .click({ force: true });
      } else if (exit === "sidebar") {
        await page
          .locator(`a[href="${listPath}"]`)
          .filter({ hasText: name })
          .first()
          .click({ force: true });
      } else {
        await page.getByRole("button", { name: "Open command palette" }).click({ force: true });
        await page.getByRole("option", { name: new RegExp(`^${name}`) }).click({ force: true });
      }
      await page.clock.runFor(400);
      await page.clock.resume();
      await expect(page).toHaveURL(
        (url) => url.pathname === listPath && !url.searchParams.has("q"),
      );
      await expect(search).toHaveValue("");
      await checkpoint(page, "reset-destination");
      await page.goBack();
      await expect(page).toHaveURL(
        (url) => url.pathname === listPath && url.searchParams.get("q") === term,
      );
      await expect(search).toHaveValue(term);
      await checkpoint(page, "back");
    });
  }

  return { listPath, openList, traces, checkpoint };
}
