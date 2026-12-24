import { expect } from "../fixtures.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { CalibrationApi } from "../serial-bench/calibration-api.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";
import { MINIPAR_PAR_PROCEDURE } from "../serial-bench/seeded-procedures.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(180_000);

const TRUTH: MiniParTruth = {
  slope: 1.0412,
  intercept: -2.3307,
  channelCoefficients: [
    0.0014, 0.0013, 0.0016, 0.0012, 0.0015, 0.0014, 0.0013, 0.0016, 0.0012, 0.0015,
  ],
};

const LIGHT_AT = new Map([
  ["a first light level", 400],
  ["a second light level", 800],
  ["darkness", 0],
]);

// A MiniPAR reports no serial, so the operator names each unit; the seed holds one MiniPAR.
const DEVICE_NAME = "[Seed] MiniPAR Sensor 01";

test("measures a second unit after Next unit, in the same sitting as the first", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2882);
  serialBench.plug(new MiniParConsole("minipar-01", model.miniParSensor(TRUTH)));
  serialBench.plug(new MiniParConsole("minipar-02", model.miniParSensor(TRUTH)));
  const wizard = new CalibrationWizardPage(page);
  const api = new CalibrationApi(page.request);

  const deviceId = await wizard.openCalibrationTab(DEVICE_NAME);
  const runsBefore = await api.sittingsByRun(deviceId);
  await wizard.openSitting(MINIPAR_PAR_PROCEDURE);

  async function measure(unitId: string): Promise<void> {
    await wizard.connectDevice(serialBench, unitId);
    await page.getByRole("radio", { name: DEVICE_NAME }).check();
    await wizard.continue();
    await wizard.acknowledge(/Place the MiniPAR next to the reference PAR sensor/);
    for (const [setup, par] of LIGHT_AT) {
      await wizard.waitForPrompt(`Set up ${setup}, then wait`);
      model.setLight(par);
      await wizard.continue();
      await wizard.recordReference(model.referencePar);
    }
    await expect(page.getByText(`${DEVICE_NAME} is recorded.`)).toBeVisible({ timeout: 60_000 });
  }

  await measure("minipar-01");
  await page.getByRole("button", { name: "Next unit" }).click();
  await measure("minipar-02");

  await expect(page.getByRole("button", { name: "Review 2 runs" })).toBeVisible();
  const runsAfter = await api.sittingsByRun(deviceId);
  const sittings = [...runsAfter]
    .filter(([runId]) => !runsBefore.has(runId))
    .map(([, sittingId]) => sittingId);
  expect(sittings).toHaveLength(2);
  expect(sittings[0]).toEqual(expect.any(String));
  expect(sittings[1]).toBe(sittings[0]);
});
