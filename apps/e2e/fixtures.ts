import { expect as baseExpect, test as base } from "@playwright/test";

import { watchForUnexpectedBrowserErrors } from "./expected-noise.ts";

export const test = base.extend<{ browserErrorGuard: void }>({
  browserErrorGuard: [
    async ({ page }, use) => {
      // The web app forwards these to PostHog, which has no business with a test run.
      await page.route("**/ingest/**", (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: "{}" }),
      );
      const watcher = watchForUnexpectedBrowserErrors(page);
      await use();
      baseExpect(watcher.stop(), "unexpected browser errors").toEqual([]);
    },
    { auto: true },
  ],
});

export const expect = baseExpect;
