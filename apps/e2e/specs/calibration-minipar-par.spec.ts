import type { Page } from "@playwright/test";

import { expect } from "../fixtures.ts";
import { locale } from "../helpers.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(120_000);

const TRUTH: MiniParTruth = {
  slope: 1.1,
  intercept: -4.2,
  channelCoefficients: [
    0.0016, 0.0012, 0.0015, 0.0014, 0.0013, 0.0017, 0.0011, 0.0015, 0.0014, 0.0013,
  ],
};

/** What the operator sets up at each point of the seeded sweep, in PAR. */
const LIGHT_AT = new Map([
  ["a first light level", 400],
  ["a second light level", 800],
  ["darkness", 0],
]);

const REFERENCE_PROMPT = "Enter the PAR value shown by the reference sensor";

/** The cookie banner and the passkey prompt arrive a moment after the page does. */
async function dismissIfShown(page: Page, button: string): Promise<void> {
  const dismiss = page.getByRole("button", { name: button });
  const isShown = await dismiss
    .waitFor({ state: "visible", timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (isShown) await dismiss.click();
}

async function acknowledge(page: Page, prompt: string | RegExp): Promise<void> {
  // The session rail repeats the step's text beside the prompt.
  await expect(page.getByText(prompt).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}

async function typeReference(page: Page, model: BenchModel): Promise<void> {
  await expect(page.getByText(REFERENCE_PROMPT).first()).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Value").fill(String(model.referencePar));
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await page.getByRole("button", { name: "Keep", exact: true }).click({ timeout: 30_000 });
}

test("runs the seeded manual MiniPAR PAR calibration from Connect to Done", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2880);
  const unit = new MiniParConsole("minipar-01", model.miniParSensor(TRUTH));
  serialBench.plug(unit);

  await page.goto(`/${locale}/platform/devices`);
  await dismissIfShown(page, "Not now");
  const devicePath = await page
    .getByRole("link", { name: "[Seed] MiniPAR Sensor 01" })
    .getAttribute("href");
  if (devicePath === null) {
    throw new Error("The seeded MiniPAR has no link on the device list");
  }
  await page.goto(`${devicePath}/calibration`);
  await dismissIfShown(page, "Reject all");
  await page.getByRole("button", { name: "Calibrate" }).click();

  await page.getByRole("radio", { name: /MiniPAR PAR calibration, manual bench/ }).check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  serialBench.choose("minipar-01");
  await page.getByRole("button", { name: "Connect device" }).click();
  await expect(page.getByText(/Connected to/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await acknowledge(page, /Place the MiniPAR next to the reference PAR sensor/);
  for (const [setup, par] of LIGHT_AT) {
    await expect(page.getByText(`Set up ${setup}, then wait`).first()).toBeVisible({
      timeout: 30_000,
    });
    model.setLight(par);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await typeReference(page, model);
  }

  await expect(page.getByText("par_sweep: 3 rows captured")).toBeVisible({ timeout: 30_000 });
});
