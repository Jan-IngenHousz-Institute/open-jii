// Run against production output. Supply an installed Playwright module; no app dependency.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const origin = process.env.PAGE_ORIGIN ?? "http://localhost:3120";
assert.ok(
  ["localhost", "127.0.0.1"].includes(new URL(origin).hostname),
  "Use a local production build",
);
assert.ok(
  process.env.PLAYWRIGHT_MODULE,
  "Supply PLAYWRIGHT_MODULE pointing at an installed Playwright",
);
const { chromium } = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
const output = process.env.SCREENSHOT_DIR ?? ".local/u2-proof/screenshots";
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  args: ["--no-sandbox"],
});
const pages = ["/", "/about", "/how-it-works", "/contact", "/login"];
const proof = [];
try {
  for (const theme of ["light", "dark"]) {
    for (const width of [1440, 375]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 375 ? 812 : 1000 },
        colorScheme: theme,
        reducedMotion: "reduce",
      });
      await context.addInitScript((value) => localStorage.setItem("theme", value), theme);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      for (const path of pages) {
        const response = await page.goto(origin + path, { waitUntil: "networkidle" });
        assert.equal(response.status(), 200, path);
        const html = await response.text();
        assert.match(html, /<title>[^<]+ \| openJII Lab<\/title>/, path);
        assert.match(html, /name="description" content="[^"]+"/, path);
        assert.match(html, /property="og:title" content="[^"]+"/, path);
        assert.match(html, /property="og:description" content="[^"]+"/, path);
        assert.equal(await page.locator("h1").count(), 1, path);
        await page.evaluate(() => document.fonts.ready);
        const sizes = await page.evaluate(() => ({
          width: innerWidth,
          scroll: document.documentElement.scrollWidth,
        }));
        assert.ok(sizes.scroll <= sizes.width, `${path} horizontal overflow at ${width}px`);
        assert.equal(
          await page
            .locator("img")
            .evaluateAll((images) =>
              images
                .filter((i) => getComputedStyle(i).display !== "none")
                .every((i) => i.complete && i.naturalWidth > 0),
            ),
          true,
          path,
        );
        assert.deepEqual(errors, [], path);
        const screenshot = `${output}/${path === "/" ? "home" : path.slice(1)}-${width}-${theme}.png`;
        await page.screenshot({ path: screenshot, fullPage: true });
        proof.push({ path, theme, width, title: await page.title(), screenshot, overflow: false });
      }
      await page.goto(origin + "/assets/AMY-0001");
      assert.equal(new URL(page.url()).pathname, "/login");
      assert.equal(new URL(page.url()).searchParams.get("redirect"), "/assets/AMY-0001");
      await context.close();
    }
  }
  writeFileSync(`${output}/proof.json`, JSON.stringify(proof, null, 2));
  console.log(`${proof.length} production page checks passed; anonymous QR redirect preserved.`);
} finally {
  await browser.close();
}
