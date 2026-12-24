import { expect as baseExpect, test as base } from "@playwright/test";

import { watchForUnexpectedBrowserErrors } from "./expected-noise.ts";

export interface BrowserErrorOptions {
  /** Browser errors a test file's scenario causes on purpose; expected-noise.ts covers the environment. */
  expectedBrowserErrors: readonly RegExp[];
}

export const test = base.extend<
  BrowserErrorOptions & { browserErrorGuard: void; analyticsSink: void }
>({
  expectedBrowserErrors: [[], { option: true }],
  // Any key but phc_0000 starts the browser's analytics client, and hosted PostHog refuses the
  // placeholder key a run against the local flag server uses, failing the browser error check.
  analyticsSink: [
    async ({ page }, use) => {
      await page.route("**/ingest/**", (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: "{}" }),
      );
      await use();
    },
    { auto: true },
  ],
  browserErrorGuard: [
    async ({ page, expectedBrowserErrors }, use) => {
      const watcher = watchForUnexpectedBrowserErrors(page);
      await use();

      const unexpected = watcher
        .stop()
        .filter((error) => !expectedBrowserErrors.some((pattern) => pattern.test(error)));
      baseExpect(unexpected, "unexpected browser errors").toEqual([]);
    },
    { auto: true },
  ],
});

export const expect = baseExpect;
