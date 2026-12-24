import type { Locator, Page, Route } from "@playwright/test";

import { zIotDeviceGroup } from "@repo/api/domains/iot/device-group/iot-device-group.schema";

import { expect } from "../fixtures.ts";
import { AmbitConsole } from "../serial-bench/ambit-console.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { DeviceGroupApi } from "../serial-bench/device-group-api.ts";
import { AMBIT_FACTORY_PROCEDURE } from "../serial-bench/seeded-procedures.ts";
import type { SerialBench } from "../serial-bench/serial-bench.ts";

// The simulated Ambit has no ROM bootloader, so no flash here gets past its download: every
// release asset answers 404, and each flash ends at the download step with nothing recorded.

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({
  video: "on",
  expectedBrowserErrors: [/Failed to load resource: the server responded with a status of 404/],
});
test.setTimeout(180_000);

const STEP_MS = 20_000;

const DARK_BASELINE = [120, 80, 15, 22, 9, 4];

const DOWNLOAD_FAILED =
  "manifest.json could not be downloaded from the release, so nothing was written.";

const RELEASE_LIST = "/api/v1/iot/firmware/ambit/releases";
const RELEASE_ASSET = /\/api\/v1\/iot\/firmware\/ambit\/releases\/[^/]+\/assets\//;
const GROUPS = "/api/v1/device-groups";

const asset = (tag: string, name: string) => ({
  name,
  sizeBytes: 1024,
  downloadUrl: `https://example.org/${tag}/${name}`,
});

const ambitRelease = (tag: string, latest: boolean, publishedAt: string) => ({
  version: tag,
  name: tag,
  publishedAt,
  prerelease: false,
  latest,
  notesHtml: null,
  releaseUrl: `https://example.org/releases/${tag}`,
  assets: [
    "manifest.json",
    "bootloader.bin",
    "partitions.bin",
    "boot_app0.bin",
    `ambit-fw-${tag}.bin`,
  ].map((name) => asset(tag, name)),
});

// The simulated Ambit says FW:1.4.0 in its hello, so v1.5.0 is an update and v1.4.0 is not.
const RELEASES = {
  releases: [
    ambitRelease("v1.5.0", true, "2026-12-15T10:00:00.000Z"),
    ambitRelease("v1.4.0", false, "2026-12-01T10:00:00.000Z"),
  ],
};

interface Tray {
  macs: { a: string; b: string };
  names: { a: string; b: string };
}

function hexBytes(count: number): string[] {
  return Array.from({ length: count }, () =>
    Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase(),
  );
}

/** A locally administered MAC, so it is never a real unit's, and new on every run. */
function benchMac(): string {
  return ["02", ...hexBytes(5)].join(":");
}

/** Two registered Ambits, plugged into the bench. */
async function setUpTray(page: Page, serialBench: SerialBench, run: string): Promise<Tray> {
  const api = new DeviceGroupApi(page.request);
  const macs = { a: benchMac(), b: benchMac() };
  const names = { a: `Sitting Ambit A ${run}`, b: `Sitting Ambit B ${run}` };

  await api.register({ serialNumber: macs.a, deviceType: "ambit", name: names.a });
  await api.register({ serialNumber: macs.b, deviceType: "ambit", name: names.b });

  const model = new BenchModel(2482);
  serialBench.plug(
    new AmbitConsole("ambit-a", model, {
      mac: macs.a,
      parGain: 1.1893,
      darkBaseline: DARK_BASELINE,
    }),
  );
  serialBench.plug(
    new AmbitConsole("ambit-b", model, {
      mac: macs.b,
      parGain: 1.2104,
      darkBaseline: DARK_BASELINE,
    }),
  );

  return { macs, names };
}

async function serveReleases(page: Page) {
  await page.route(
    (url) => url.pathname.endsWith(RELEASE_LIST),
    (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(RELEASES),
      }),
  );
}

/** Every release asset answers 404, so a flash ends at download. */
async function refuseAssets(page: Page): Promise<{ count: number }> {
  const requests = { count: 0 };
  await page.route(
    (url) => RELEASE_ASSET.test(url.pathname),
    async (route: Route) => {
      requests.count += 1;
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: JSON.stringify({ message: "Not found" }),
      });
    },
  );
  return requests;
}

function rail(page: Page): Locator {
  return page.getByRole("complementary", { name: "This session" });
}

function flashResults(page: Page): Locator {
  return page.getByRole("list", { name: "Flash", exact: true });
}

/** An Ambit's hello names no serial, so the operator names the unit from the fleet. */
async function connectAs(
  wizard: CalibrationWizardPage,
  page: Page,
  serialBench: SerialBench,
  unitId: string,
  name: string,
) {
  await wizard.connectDevice(serialBench, unitId);
  await page.getByRole("radio", { name }).check();
}

test("flashes each Ambit of a two-unit sitting in its turn, puts both in a group made by name, and takes the next unit after a flash stops", async ({
  page,
  serialBench,
}) => {
  const run = Date.now().toString(36);
  await serveReleases(page);
  const assets = await refuseAssets(page);
  const tray = await setUpTray(page, serialBench, run);
  const wizard = new CalibrationWizardPage(page);
  const groupName = `Tray ${run}`;

  await wizard.openSitting(AMBIT_FACTORY_PROCEDURE);
  await expect(page.getByRole("combobox", { name: "Ambit release" })).toHaveText("v1.5.0", {
    timeout: STEP_MS,
  });

  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === GROUPS,
  );
  await page.getByRole("textbox", { name: "New group" }).fill(groupName);
  await page.getByRole("button", { name: "Create group" }).click();
  const groupId = zIotDeviceGroup.parse(await (await created).json()).id;
  await expect(page.getByRole("combobox", { name: "Group for this tray" })).toHaveText(groupName);

  for (const unit of ["a", "b"] as const) {
    await connectAs(wizard, page, serialBench, `ambit-${unit}`, tray.names[unit]);
    await page.getByRole("button", { name: "Flash v1.5.0" }).click();

    await expect(flashResults(page).getByText("Stopped at download")).toBeVisible({
      timeout: STEP_MS,
    });
    await expect(flashResults(page).getByText(DOWNLOAD_FAILED)).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Next unit" }).click();
  }

  await expect(rail(page).getByText("Not flashed", { exact: true })).toHaveCount(2);
  expect(assets.count).toBe(2);

  const members = await new DeviceGroupApi(page.request).members(groupId);
  expect(members.map((member) => member.serialNumber).sort()).toEqual(
    [tray.macs.a, tray.macs.b].sort(),
  );
});

test("does not flash an Ambit already on the picked release, and its row says so", async ({
  page,
  serialBench,
}) => {
  const run = Date.now().toString(36);
  await serveReleases(page);
  const assets = await refuseAssets(page);
  const tray = await setUpTray(page, serialBench, run);
  const wizard = new CalibrationWizardPage(page);

  await wizard.openSitting(AMBIT_FACTORY_PROCEDURE);
  const release = page.getByRole("combobox", { name: "Ambit release" });
  await expect(release).toHaveText("v1.5.0", { timeout: STEP_MS });
  await release.click();
  await page.getByRole("option").filter({ hasText: "v1.4.0" }).click();

  await connectAs(wizard, page, serialBench, "ambit-a", tray.names.a);
  await page.getByRole("button", { name: "Flash v1.4.0" }).click();

  await expect(rail(page).getByText("Already on the release", { exact: true })).toBeVisible({
    timeout: STEP_MS,
  });
  await expect(rail(page).getByText("Already on v1.4.0.")).toBeVisible();
  expect(assets.count).toBe(0);
});
