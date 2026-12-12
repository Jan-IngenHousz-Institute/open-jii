import { expect, test } from "../fixtures.ts";
import { dismissCookieBanner, locale } from "../helpers.ts";
import { testSharedFilters, testSearchAndClear } from "../list-filters.ts";

const filters = { status: "active", visibility: "public" };

testSharedFilters({
  view: "experiment",
  filters,
  chips: ["Status is Active", "Visibility is Public"],
  shown: "[Seed] Winter Wheat Phenotyping",
});

testSearchAndClear({
  view: "experiment",
  filters,
  term: "Wheat",
  matchingName: "[Seed] Winter Wheat Phenotyping",
  excludedName: "[Seed] Soil Health Monitoring — Midwest",
});

testSearchAndClear({
  view: "experiment",
  archived: true,
  filters: { visibility: "public,private" },
  term: "Lighting",
  matchingName: "[Seed] Indoor Lighting Calibration",
  excludedName: "[Seed] Barley Root Imaging",
});

test("the Filter menu floats over the list, and chips edit and remove values", async ({ page }) => {
  await page.goto(`/${locale}/platform/experiments`);
  await dismissCookieBanner(page);

  const table = page.getByRole("table");
  await expect(table.getByRole("link").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  const before = await table.boundingBox();

  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("option", { name: "Status" }).click();
  const statuses = page.getByRole("listbox", { name: "Status" });
  await expect(statuses).toBeVisible();
  expect((await table.boundingBox())?.y).toBe(before?.y);

  await statuses.getByRole("option", { name: "Active" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("status") === "active");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(statuses).toHaveCount(0);
  await expect(page.getByRole("listbox", { name: "Filter" })).toHaveCount(0);

  const activeChip = page.getByRole("group", { name: "Status is Active" });
  await activeChip.getByRole("button", { name: "Active", exact: true }).click();
  await page
    .getByRole("listbox", { name: "Status" })
    .getByRole("option", { name: "Stale" })
    .click();
  await expect(page).toHaveURL((url) => url.searchParams.get("status") === "active,stale");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox", { name: "Status" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Status is Stale" })).toBeVisible();

  await activeChip.getByRole("button", { name: "Remove Status is Active" }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("status") === "stale");
  await expect(activeChip).toHaveCount(0);
});
