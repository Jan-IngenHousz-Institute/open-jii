import type { Page } from "@playwright/test";

import { test as base, expect } from "../fixtures.ts";
import { SerialBench } from "./serial-bench.ts";
import { serialStandInScript } from "./serial-stand-in.ts";
import type { SerialStandIn } from "./serial-stand-in.ts";

declare global {
  interface Window {
    serialBench?: SerialStandIn;
  }
}

/** Installs the simulated serial ports in the page and returns the Node side that drives them. */
async function attachSerialBench(page: Page): Promise<SerialBench> {
  const bench = new SerialBench({
    deliver: (portId, chunk) =>
      page.evaluate(({ id, text }) => window.serialBench?.deliver(id, text), {
        id: portId,
        text: chunk,
      }),
    unplug: (portId) => page.evaluate((id) => window.serialBench?.unplug(id), portId),
  });

  await page.exposeBinding("serialBenchRequestPort", () => bench.requestPort());
  await page.exposeBinding("serialBenchWrite", (_source, portId: string, text: string) => {
    bench.write(portId, text);
  });
  await page.addInitScript({ content: serialStandInScript() });

  // The cookie banner and the passkey prompt open over a page a moment after it loads.
  // Playwright tries handlers in the order they were added, and the prompt is a modal that
  // blocks a click on the banner, so the prompt's handler goes first.
  await page.addLocatorHandler(page.getByRole("button", { name: "Not now" }), (button) =>
    button.click(),
  );
  await page.addLocatorHandler(page.getByRole("button", { name: "Reject all" }), (button) =>
    button.click(),
  );

  // With a PostHog key set the browser's analytics client starts, and its calls would fail
  // the browser error check.
  await page.route("**/ingest/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "{}" }),
  );
  return bench;
}

export const test = base.extend<{ serialBench: SerialBench }>({
  serialBench: async ({ page }, use) => {
    const bench = await attachSerialBench(page);
    await use(bench);
    expect(bench.unitErrors, "writes a simulated unit could not answer").toEqual([]);
    expect(bench.failedDeliveries, "replies that never reached the page").toEqual([]);
  },
});
