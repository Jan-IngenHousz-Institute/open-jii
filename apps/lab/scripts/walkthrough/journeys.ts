import type { BrowserContext, Page } from "playwright";

import type { Chapter } from "./media.ts";

export async function recordJourneys(
  context: BrowserContext,
  origin: string,
  cookies: Record<string, string>,
) {
  const page = await context.newPage();
  const started = performance.now();
  const chapters: Chapter[] = [];
  async function identity(role: string) {
    await context.clearCookies();
    await context.addCookies([
      {
        name: "__Secure-jii-assets.session_token",
        value: cookies[role],
        domain: "127.0.0.1",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
  }
  async function visit(path: string, heading: string) {
    await page.goto(`${origin}${path}`);
    await page.getByRole("heading", { name: heading, exact: true }).waitFor();
  }
  async function chapter(title: string, work: () => Promise<void>) {
    const start = performance.now();
    chapters.push({
      title,
      seconds: chapters.length ? (start - started) / 1000 : 0,
    });
    await page.evaluate((title) => {
      if (location.origin === "null") return;
      sessionStorage.setItem("walkthrough-chapter", title);
      const label = document.getElementById("walkthrough-label");
      if (label)
        label.textContent = `${title}\nLOCAL DEMONSTRATION · Synthetic records\nSIMULATED telemetry · Live sync disabled`;
    }, title);
    console.info(`Recording: ${title}`);
    await work();
    await page.waitForTimeout(Math.max(0, 16000 - (performance.now() - start)));
  }
  await identity("researcher");
  await chapter("Browse and find an asset", async () => {
    await visit("/assets", "Assets");
    await page.getByPlaceholder("Search tag or serial… /").fill("MSQ-0001");
    await page.waitForTimeout(2000);
    await page.getByRole("link", { name: "MSQ-0001", exact: true }).click();
    await page.getByRole("heading", { name: "MSQ-0001", exact: true }).waitFor();
  });
  await chapter("Request an instrument", async () => {
    await visit("/requests?tab=requested", "Requests and reservations");
    await page.getByRole("button", { name: "Request instruments", exact: true }).click();
    await choice(page, "Requester", "Demo researcher");
    await choice(page, "Instrument type", "MultispeQ");
    await choice(page, "Project", "Demo photosynthesis study");
    await choice(page, "Location", /Demo greenhouse/);
    await page
      .getByLabel("Start", { exact: false })
      .fill(new Date(Date.now() - 3600000).toISOString().slice(0, 16));
    await page.getByLabel("Notes", { exact: true }).fill("Synthetic loan for the walkthrough");
    await page.getByRole("button", { name: "Save", exact: true }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(3000);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Approve", exact: true }).waitFor();
  });
  await chapter("Administrator approval", async () => {
    await identity("administrator");
    await visit("/requests?tab=requested", "Requests and reservations");
    await page.getByRole("button", { name: "Approve", exact: true }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(2500);
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await page.waitForTimeout(1500);
    await page.goto(`${origin}/requests?tab=approved`);
    await page.getByRole("button", { name: "Fulfil", exact: true }).waitFor();
  });
  await chapter("Collect and record custody", async () => {
    await page.getByRole("button", { name: "Fulfil", exact: true }).click();
    await page.getByRole("checkbox", { name: /MSQ-0001/ }).check();
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: "Continue to checkout (1)", exact: true }).click();
    await page.getByLabel("Purpose", { exact: true }).fill("Synthetic measurement session");
    await page.getByRole("button", { name: "Save", exact: true }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(3000);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await visit("/assets/MSQ-0001", "MSQ-0001");
    await page.getByText("Demo researcher", { exact: true }).first().waitFor();
  });
  await chapter("Return the instrument", async () => {
    await page.getByRole("button", { name: "Return", exact: true }).click();
    await choice(page, "Condition", "good");
    await choice(page, "Return location (empty = home)", /Demo instrument store/);
    await page.getByRole("button", { name: "Save", exact: true }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(3000);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByText("available", { exact: true }).first().waitFor();
  });
  await chapter("Admin sync and discovered equipment", async () => {
    await visit("/admin/sync", "Telemetry sync");
    if (!(await page.getByRole("button", { name: "Sync now", exact: true }).isDisabled()))
      throw new Error("Live sync must stay disabled in this recording");
    await page.waitForTimeout(5000);
    await visit("/unregistered", "Unregistered instruments");
    await page.getByText("SIMULATED-local-walkthrough", { exact: true }).waitFor();
  });
  await chapter("Account and privacy controls", async () => {
    await identity("researcher");
    await visit("/account", "Your account and data");
    await page.getByRole("button", { name: "Download my data", exact: true }).waitFor();
    await page.waitForTimeout(4000);
    await page.getByText("Request account closure", { exact: true }).scrollIntoViewIfNeeded();
  });
  await context.close();
  const video = page.video();
  if (!video) throw new Error("Playwright did not record a video");
  return { raw: await video.path(), chapters };
}
async function choice(page: Page, label: string, name: string | RegExp) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name, exact: typeof name === "string" }).click();
}
