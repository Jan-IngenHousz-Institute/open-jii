import type { Page } from "@playwright/test";

import { enterPulseExample, pulseExample } from "../docs-media/multispeq.ts";
import { expect, test } from "../fixtures.ts";
import { dismissCookieBanner, locale } from "../helpers.ts";

async function openWizard(page: Page) {
  await page.goto(`/${locale}/platform/protocols/new`, { waitUntil: "networkidle" });
  await dismissCookieBanner(page);
}

test("the offline preview fits a narrow screen without device support", async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(Navigator.prototype, "serial");
    Reflect.deleteProperty(Navigator.prototype, "bluetooth");
  });
  await openWizard(page);
  await enterPulseExample(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText(/doesn't support Web Bluetooth or Web Serial/)).toBeVisible();
  await page.getByRole("button", { name: /Repeat 4.*790.*810 ms/ }).click();
  await expect(page.getByText("10 × 1 × 2000 µs = 20 ms")).toBeVisible();
  expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(390);
});

test("reviewing a key change preserves the interval reference and can be undone", async ({
  page,
}) => {
  await openWizard(page);
  const editor = await enterPulseExample(
    page,
    pulseExample.replace("pulse_distance", "pulse_distnace"),
  );
  await expect(page.getByText("Known subtotal")).toBeVisible();
  await page.getByRole("button", { name: /Review suggestion.*pulse_distance/ }).click();
  await expect(editor).toContainText("pulse_distnace");
  await page.getByRole("button", { name: "Apply change" }).click();
  await expect(page.getByText("Draft checks passed")).toBeVisible();
  await expect(editor).toContainText('"pulse_distance": ["@s0"]');
  await expect(page.getByText("Pulse train · 60 ms", { exact: true })).toBeVisible();
  await expect(page.getByText("Wait · 750 ms", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Repeat 3.*1000 µs.*530.*540 ms/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Repeat 4.*2000 µs.*790.*810 ms/ })).toBeVisible();
  await page.getByRole("button", { name: "Undo key change" }).click();
  await expect(editor).toContainText('"pulse_distnace": ["@s0"]');
  await expect(page.getByText("Known subtotal")).toBeVisible();
  await expect(page.getByText("Scheduled time")).toHaveCount(0);
});

test("a broken edit immediately disables Next and Run on an identified board", async ({ page }) => {
  await page.addInitScript(() => {
    // Simulate the USB transport only. The real identity handler must finish without a newline.
    const reply = new TransformStream<Uint8Array, Uint8Array>();
    const writer = reply.writable.getWriter();
    const port = {
      readable: reply.readable,
      writable: new WritableStream<Uint8Array>({
        async write(bytes) {
          const command = new TextDecoder().decode(bytes).trim();
          const identity = {
            device_name: "MultispeQ",
            device_version: "2",
            device_firmware: 3.211,
          };
          if (command === "hello")
            await writer.write(new TextEncoder().encode("MultispeQ Ready\n"));
          else if (command === "device_info")
            await writer.write(new TextEncoder().encode(JSON.stringify(identity)));
          else throw new Error(`Unexpected command ${command}`);
        },
      }),
      open: () => Promise.resolve(),
      close: () => Promise.resolve(),
      getInfo: () => ({ usbVendorId: 5824, usbProductId: 1155 }),
    };
    Object.defineProperty(navigator, "serial", {
      value: Object.assign(new EventTarget(), { requestPort: () => Promise.resolve(port) }),
    });
  });
  await openWizard(page);
  const editor = await enterPulseExample(page);
  const next = page.getByRole("button", { name: "Next", exact: true });
  await expect(page.getByText("Scheduled time")).toBeVisible();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Version 3.211", { exact: true })).toBeVisible();
  const run = page.getByRole("button", { name: "Run Protocol", exact: true });
  await expect(run).toBeEnabled();
  await expect(next).toBeEnabled();
  const strict = page.getByRole("checkbox", { name: "Strict validation", exact: true });
  await strict.check();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText('[{"legacy_extension":1}]');
  await expect(page.getByText(/Unrecognized/)).toBeVisible();
  await expect(next).toBeDisabled();
  await strict.uncheck();
  await expect(next).toBeEnabled();
  await expect(run).toBeEnabled();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText('[{"pulses":[1],"pulsed_lights":[[3]]}]');
  await expect(page.getByText(/Required pulse value missing/).first()).toBeVisible();
  await expect(run).toBeDisabled();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText('{"pulses":');
  expect(await next.isDisabled()).toBe(true);
  expect(await run.isDisabled()).toBe(true);
  await expect(page.getByText(/Fix the JSON to resume checks/)).toBeVisible();
  await expect(page.getByText("Scheduled time")).toHaveCount(0);
  await expect(next).toBeDisabled();
  await expect(run).toBeDisabled();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("[]");
  await expect(next).toBeEnabled();
  await expect(run).toBeDisabled();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(pulseExample.replace('"pulses":', '"do_when": [2, 4], "pulses":'));
  await expect(page.getByRole("button", { name: /Repeat 4.*270.*290 ms/ })).toBeVisible();
  await expect(run).toBeEnabled();
  await expect(next).toBeEnabled();
  await next.click();
  await expect(editor).not.toBeVisible();
});

test("the timing picker keeps focus across block pages and zooms to a late cycle", async ({
  page,
}) => {
  await openWizard(page);
  const probe = {
    label: "Late probe",
    pulses: [2, 20],
    pulse_distance: [1000, 2000],
    pulsed_lights: [[3], [3]],
    nonpulsed_lights_brightness: [[0], [0]],
    pulse_length: [[30], [30]],
    pulsed_lights_brightness: [[80], [80]],
    detectors: [[1], [1]],
  };
  await enterPulseExample(
    page,
    JSON.stringify(
      [{ set_repeats: 101, _protocol_set_: [probe, { label: "End", do_once: -1, e_time: 0 }] }],
      null,
      2,
    ),
  );
  const next = page.getByRole("button", { name: "Next block" });
  const picker = page.getByRole("combobox", { name: "Go to block" });
  await picker.selectOption("99");
  await next.click();
  await expect(next).toBeFocused();
  await expect(picker).toHaveValue("100");
  await expect(page.locator(".cm-activeLine")).toContainText("Late probe");
  await page.getByRole("button", { name: /Cycle 2 · Pulse train/ }).click();
  await expect(page.locator(".cm-activeLine")).toContainText("2000");
  await page.getByRole("button", { name: "Cycle", exact: true }).click();
  await page.getByRole("slider", { name: "Pulse intervals" }).press("End");
  await expect(page.getByText("LED · Pulse intervals 13–20 / 20")).toBeVisible();
  await next.click();
  await expect(page.getByRole("button", { name: "Full run" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});
