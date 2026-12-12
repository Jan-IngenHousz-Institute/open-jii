import { expect, test } from "../fixtures.ts";
import {
  waitForListBrowse,
  dismissCookieBanner,
  expectSearchSurvivesReopen,
  locale,
} from "../helpers.ts";

test("a shared filtered link opens the filtered list and clears back to all", async ({ page }) => {
  const filtered = waitForListBrowse(page, "protocol", { family: "ambyte", visibility: "public" });

  await page.goto(`/${locale}/platform/protocols?family=ambyte&visibility=public`);
  await dismissCookieBanner(page);
  await filtered;

  await expect(page.getByRole("group", { name: "Family is Ambyte" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Visibility is Public" })).toBeVisible();
  await expect(page.getByRole("link", { name: "[Seed] Soil Moisture Probe" })).toBeVisible();
  await expect(page.getByRole("link", { name: "[Seed] Chlorophyll Fluorescence v1" })).toHaveCount(
    0,
  );

  const cleared = waitForListBrowse(page, "protocol", { family: null, visibility: null });
  await page.getByRole("button", { name: "Clear filters" }).click();
  await cleared;

  await expect(page).toHaveURL(
    (url) => !url.search.includes("family") && !url.search.includes("visibility"),
  );
  await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "[Seed] Soil Moisture Probe" })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "[Seed] Chlorophyll Fluorescence v1" }),
  ).toBeVisible();
});

test("protocols search survives reload and a shared link with filters and sort", async ({
  page,
}) => {
  const sort = JSON.stringify([{ field: "name", direction: "asc" }]);
  await page.goto(
    `/${locale}/platform/protocols?family=ambyte&visibility=public&sort=${encodeURIComponent(sort)}`,
  );
  await dismissCookieBanner(page);

  await expect(
    page.getByRole("link", { name: "[Seed] Soil Moisture Probe", exact: true }).first(),
  ).toBeVisible();

  const search = page.getByPlaceholder("Search protocols...", { exact: true });
  await search.fill("Light & Temperature");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Light & Temperature");
  await expect(
    page.getByRole("link", { name: "[Seed] Soil Moisture Probe", exact: true }),
  ).toHaveCount(0);

  await expectSearchSurvivesReopen(page, {
    search,
    term: "Light & Temperature",
    matchingName: "[Seed] Ambient Light & Temperature",
    excludedName: "[Seed] Soil Moisture Probe",
  });

  await search.clear();
  await expect(page).toHaveURL((url) => !url.searchParams.has("q"));
  expect(new URL(page.url()).searchParams.get("sort")).toBe(sort);
  for (const [key, value] of new URLSearchParams("family=ambyte&visibility=public")) {
    expect(new URL(page.url()).searchParams.get(key)).toBe(value);
  }
  await expect(
    page.getByRole("link", { name: "[Seed] Soil Moisture Probe", exact: true }).first(),
  ).toBeVisible();
});
