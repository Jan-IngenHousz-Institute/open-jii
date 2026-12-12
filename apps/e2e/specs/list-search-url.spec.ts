import { expect, test } from "../fixtures.ts";
import { expectSearchSurvivesReopen } from "../helpers.ts";
import { freeze, testListNavigation } from "../list-navigation.ts";

test.setTimeout(60_000);

const rowName = "[Seed] Winter Wheat Phenotyping";
const term = "Winter Wheat";
const { listPath, openList } = testListNavigation("experiment", rowName, term);

test("a committed search cannot undo a newer departure flush", async ({ page }) => {
  const search = await openList(page);
  const row = page.getByRole("link", { name: rowName }).first();
  const destination = await row.getAttribute("href");
  const historyLength = await page.evaluate(() => history.length);
  const firstSearch = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/v1/search" &&
      url.searchParams.get("view") === "experiment" &&
      url.searchParams.get("query") === "Winter"
    );
  });
  await search.fill("Winter");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Winter");
  expect((await firstSearch).ok()).toBe(true);
  // The old rows remain visible but inert until the first search has rendered.
  await row.click({ trial: true });
  // Freezing before the commit stalls Next's own handling of the native write, not the app's.
  await freeze(page);
  await search.fill(term);
  expect(new URL(page.url()).searchParams.get("q")).toBe("Winter");
  await row.click({ force: true });
  await page.clock.runFor(400);
  await page.clock.resume();
  await expect(page).toHaveURL(
    (url) => url.pathname === destination && !url.searchParams.has("q"),
    { timeout: 20_000 },
  );
  await page.goBack();
  await expect(page).toHaveURL(
    (url) => url.pathname === listPath && url.searchParams.get("q") === term,
  );
  await expect(search).toHaveValue(term);
  await expect(page.getByRole("link", { name: rowName }).first()).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);
  await page.goForward();
  await expect(page).toHaveURL(
    (url) => url.pathname === destination && !url.searchParams.has("q"),
    { timeout: 20_000 },
  );
});

// Reload inside the 300 ms URL debounce may lose the draft. Chromium selects the
// reload target before beforeunload; changing history during that event is too late.
test("reloading after the search commits restores the entire term", async ({ page }) => {
  const search = await openList(page);
  await freeze(page);
  await search.fill(term);
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);
  await page.clock.runFor(300);
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === term);

  await page.clock.resume();
  await expectSearchSurvivesReopen(page, {
    search,
    term,
    matchingName: rowName,
    excludedName: "[Seed] Soil Health Monitoring — Midwest",
  });
});
