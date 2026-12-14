import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

test.beforeAll(async () => {
  const manifest = JSON.parse(
    await readFile("../web/.next/standalone/apps/web/.next/routes-manifest.json", "utf8"),
  ) as { rewrites: Record<string, { source: string; destination: string }[]> };
  const routes = Object.values(manifest.rewrites)
    .flat()
    .filter((route) => route.source.startsWith("/ingest"));
  expect(routes.map(({ source, destination }) => [source, destination])).toEqual([
    ["/ingest/static/:path*", "http://127.0.0.1:1/static/:path*"],
    ["/ingest/:path*", "http://127.0.0.1:1/:path*"],
  ]);
});

test("declining in the web banner leaves only a shared decline and timestamp", async ({ page }) => {
  const events: unknown[] = [];
  const recordings: string[] = [];
  const origin = "https://openjii.org";
  const name = "openjii_analytics_consent";
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", {
      value: navigator.userAgent.replace("HeadlessChrome", "Chrome"),
    });
    Object.defineProperty(navigator, "webdriver", { value: false });
    Object.defineProperty(navigator, "userAgentData", { value: undefined });
  });
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/ingest/")) {
      const response = await route.fetch({
        url: "http://127.0.0.1:31777" + url.pathname + url.search,
        maxRedirects: 0,
      });
      return route.fulfill({ response });
    }
    if (url.pathname === "/ingest/s/") recordings.push(url.pathname);
    if (url.pathname.endsWith("/e/")) {
      let body = req.postDataBuffer() ?? Buffer.alloc(0);
      if (body[0] === 31) body = gunzipSync(body, { maxOutputLength: 1024 * 1024 });
      const payload = JSON.parse(body.toString()) as { batch: unknown[] };
      events.push(...payload.batch);
    }
    if (url.pathname.includes("/static/"))
      return route.fulfill({ contentType: "text/javascript", body: "" });
    return route.fulfill({ json: {} });
  });
  await page.goto(origin + "/en-US/cookie-settings");
  await page.getByRole("button", { name: "Reject all" }).click();
  await page.waitForLoadState("networkidle");
  const beforeReload = events.length;
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByText("Disabled", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Your choice applies to openJII and Lab for 365 days. You can change it here.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect.poll(() => events.length).toBeGreaterThan(beforeReload);
  for (const event of events)
    expect(event).toMatchObject({
      properties: { distinct_id: "$posthog_cookieless", $cookieless_mode: true, service: "web" },
    });
  expect(recordings).toEqual([]);
  const state = await page.evaluate(() => ({
    cookies: document.cookie
      .split("; ")
      .filter((c) => /^(openjii_analytics|ph_|__ph_|jii_cookie)/.test(c))
      .sort(),
    storage: [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) =>
      /^(openjii_analytics|ph_|__ph_|_postHog)/.test(k),
    ),
  }));
  expect(state).toEqual({
    cookies: [name + "=0", expect.stringMatching(/^openjii_analytics_consent_out_at=\d+$/)],
    storage: [],
  });
});
