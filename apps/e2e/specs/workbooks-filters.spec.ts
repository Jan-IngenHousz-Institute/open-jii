import { expect, test } from "../fixtures.ts";
import {
  waitForListBrowse,
  dismissCookieBanner,
  expectSearchSurvivesReopen,
  locale,
} from "../helpers.ts";

test("a shared filtered link opens the filtered list and clears back to all", async ({ page }) => {
  const filtered = waitForListBrowse(page, "workbook", { visibility: "public" });

  await page.goto(`/${locale}/platform/workbooks?visibility=public`);
  await dismissCookieBanner(page);
  await filtered;

  await expect(page.getByRole("group", { name: "Visibility is Public" })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "[Seed] Wheat Phenotyping Workbook" }).first(),
  ).toBeVisible();

  const cleared = waitForListBrowse(page, "workbook", { visibility: null });
  await page.getByRole("button", { name: "Clear filters" }).click();
  await cleared;

  await expect(page).toHaveURL((url) => !url.search.includes("visibility"));
  await expect(page.getByRole("button", { name: "Filter", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
});

test("workbooks search survives reload and a shared link with filters and sort", async ({
  page,
}) => {
  const sort = JSON.stringify([{ field: "name", direction: "asc" }]);
  await page.goto(
    `/${locale}/platform/workbooks?visibility=public&sort=${encodeURIComponent(sort)}`,
  );
  await dismissCookieBanner(page);

  await expect(
    page.getByRole("link", { name: "[Seed] Corn Measurement Workbook", exact: true }).first(),
  ).toBeVisible();

  const search = page.getByPlaceholder("Search workbooks...", { exact: true });
  await search.fill("Wheat");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Wheat");
  await expect(
    page.getByRole("link", { name: "[Seed] Corn Measurement Workbook", exact: true }),
  ).toHaveCount(0);

  await expectSearchSurvivesReopen(page, {
    search,
    term: "Wheat",
    matchingName: "[Seed] Wheat Phenotyping Workbook",
    excludedName: "[Seed] Corn Measurement Workbook",
  });

  await search.clear();
  await expect(page).toHaveURL((url) => !url.searchParams.has("q"));
  expect(new URL(page.url()).searchParams.get("sort")).toBe(sort);
  for (const [key, value] of new URLSearchParams("visibility=public")) {
    expect(new URL(page.url()).searchParams.get(key)).toBe(value);
  }
  await expect(
    page.getByRole("link", { name: "[Seed] Corn Measurement Workbook", exact: true }).first(),
  ).toBeVisible();
});
