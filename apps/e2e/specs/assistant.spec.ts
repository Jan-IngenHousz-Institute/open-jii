import type { Page } from "@playwright/test";

import { expect, test } from "../fixtures.ts";
import { dismissCookieBanner, locale } from "../helpers.ts";

const experiments = `/${locale}/platform/experiments`;

const panel = (page: Page) => page.getByRole("complementary", { name: "Ask openJII" });
const chat = (page: Page) => panel(page).getByRole("region", { name: "Chat" });
const box = (page: Page) => panel(page).getByRole("textbox", { name: "Question" });

/** The numbers of the long answer's lines, in the order they are drawn. */
async function lineNumbers(page: Page) {
  const lines = await chat(page).locator("p", { hasText: "of a long answer." }).allTextContents();
  return lines.map((line) => Number(/^Line (\d+)/.exec(line)?.[1]));
}
const oneTo = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

async function open(page: Page) {
  await page.goto(experiments);
  await dismissCookieBanner(page);
  await expect(page.getByRole("button", { name: "Ask openJII" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+j");
  await expect(box(page)).toBeFocused();
}

test.describe("Ask openJII", () => {
  test.skip(
    !process.env.E2E_STAND_INS_PORT,
    "Needs `pnpm assistant-stand-ins` and a stack that uses it, see README.md.",
  );

  test("asks, watches and keeps the chat across pages", async ({ page }) => {
    const elsewhere: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("elsewhere.example")) elsewhere.push(request.url());
    });
    await open(page);
    const left = panel(page).getByText(/\d+ questions left today/);
    const before = Number.parseInt((await left.textContent()) ?? "", 10);

    await page.keyboard.type("Which line keeps the highest Phi2?");
    await page.keyboard.press("Enter");
    await expect(chat(page)).toContainText("Treat it as a first sign.", { timeout: 20_000 });
    await expect(left).toHaveText(new RegExp(`^${before - 1} `));

    // What the model wrote for another site is there to read, and nothing else.
    await expect(chat(page)).toContainText("a paper (https://elsewhere.example/paper)");
    await expect(chat(page).locator("img, script, a[href*='elsewhere']")).toHaveCount(0);
    expect(elsewhere).toEqual([]);

    await page.keyboard.type("Half a question");
    // Beside the panel the sidebar has stepped aside at this width.
    await page.getByRole("button", { name: "Toggle Sidebar" }).first().click();
    await page.getByRole("link", { name: "Workbooks", exact: true }).first().click();
    await page.waitForURL("**/platform/workbooks**");
    await expect(box(page)).toHaveValue("Half a question");
    await chat(page).getByRole("link", { name: "the list" }).click();
    await page.waitForURL("**/platform/experiments**");
    await expect(chat(page)).toContainText("Treat it as a first sign.");
    await expect(box(page)).toHaveValue("Half a question");
  });

  test("shows the rest of an answer after a reload, and stops it", async ({ page }) => {
    await open(page);
    await page.keyboard.type("Give me a long answer");
    await page.keyboard.press("Enter");
    await expect(chat(page)).toContainText("Line 5 of a long answer.", { timeout: 20_000 });

    await page.reload();
    await expect(chat(page)).toContainText("Line 12 of a long answer.", { timeout: 20_000 });
    const arriving = await lineNumbers(page);
    expect(arriving.length).toBeGreaterThanOrEqual(12);
    expect(arriving).toEqual(oneTo(arriving.length));

    await panel(page).getByRole("button", { name: "Stop the answer" }).click();
    await expect(chat(page).getByText("You stopped this answer")).toBeVisible();

    const kept = await lineNumbers(page);
    expect(kept.length).toBeGreaterThanOrEqual(arriving.length);
    expect(kept).toEqual(oneTo(kept.length));
    await page.reload();
    await expect(chat(page).getByText("You stopped this answer")).toBeVisible();
    expect(await lineNumbers(page)).toEqual(kept);
  });

  test("says what to do about a fault, and starts over", async ({ page }) => {
    await open(page);
    await page.keyboard.type("Show me a fault");
    await page.keyboard.press("Enter");
    await expect(chat(page).getByText("The AI model did not respond")).toBeVisible({
      timeout: 20_000,
    });
    await expect(chat(page).getByRole("button", { name: "Try again" })).toBeVisible();

    await panel(page).getByRole("button", { name: "New chat" }).click();
    await expect(panel(page).getByText("What do you want to know?")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toBeHidden();
    await expect(page.getByRole("button", { name: "Ask openJII" })).toBeFocused();
  });
});
