import { expect as baseExpect, test as base } from "@playwright/test";

import { watchForUnexpectedBrowserErrors } from "./expected-noise.ts";

export interface BrowserErrorOptions {
  /** Browser errors a test file's scenario causes on purpose; expected-noise.ts covers the environment. */
  expectedBrowserErrors: readonly RegExp[];
}

export const test = base.extend<BrowserErrorOptions & { browserErrorGuard: void }>({
  expectedBrowserErrors: [[], { option: true }],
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
