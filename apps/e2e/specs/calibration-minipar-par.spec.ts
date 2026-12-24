import { expect } from "../fixtures.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { CalibrationApi } from "../serial-bench/calibration-api.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";
import { MINIPAR_PAR_PROCEDURE, SEEDED_MINIPAR_MAC } from "../serial-bench/seeded-procedures.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({
  video: "on",
  // The transport logs the read that fails when a unit is pulled; this spec swaps units on purpose.
  expectedBrowserErrors: [
    /^console\.error: Error reading from serial port: NetworkError: The device has been lost\.$/,
  ],
});
test.setTimeout(120_000);

const TRUTH: MiniParTruth = {
  slope: 1.0937,
  intercept: -4.2181,
  channelCoefficients: [
    0.0016, 0.0012, 0.0015, 0.0014, 0.0013, 0.0017, 0.0011, 0.0015, 0.0014, 0.0013,
  ],
  mac: SEEDED_MINIPAR_MAC,
};

/** A unit of the same model whose eFuse MAC is not the seeded device's serial. */
const OTHER_MAC = "A4:CF:12:6B:3E:09";

/** The line the seed records the unit as holding, written and verified, so par and par_raw differ. */
const HELD_LINE = { slope: 0.96, intercept: -1.08 };

/** What the operator sets up at each point of the seeded sweep, in PAR. */
const LIGHT_AT = new Map([
  ["a first light level", 400],
  ["a second light level", 800],
  ["darkness", 0],
]);

const CHECK_PAR = 600;

/** The wire carries six significant digits (write-back.ts formatCoefficient), the unit a float32. */
const WIRE_PRECISION = 1e-5;

function relativeError(actual: number, expected: number): number {
  return Math.abs(actual / expected - 1);
}

test("runs the seeded manual MiniPAR PAR calibration from Connect to Done, writing only to the unit whose serial is the device's", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2880);
  const unit = new MiniParConsole("minipar-01", model.miniParSensor(TRUTH), HELD_LINE);
  serialBench.plug(unit);
  const wizard = new CalibrationWizardPage(page);

  const deviceId = await wizard.openCalibrationTab("[Seed] MiniPAR Sensor 01");
  const sessionsBefore = await wizard.approvedSessions(MINIPAR_PAR_PROCEDURE);
  await wizard.start(MINIPAR_PAR_PROCEDURE);
  await wizard.connect(serialBench, "minipar-01");

  await wizard.acknowledge(/Place the MiniPAR next to the reference PAR sensor/);
  for (const [setup, par] of LIGHT_AT) {
    await wizard.waitForPrompt(`Set up ${setup}, then wait`);
    model.setLight(par);
    await wizard.continue();
    await wizard.recordReference(model.referencePar);
  }

  await wizard.approve(1);
  await wizard.expectUnitSerial(SEEDED_MINIPAR_MAC, SEEDED_MINIPAR_MAC);

  // Another unit swapped onto the port is refused before anything is written to it.
  serialBench.plug(
    new MiniParConsole("minipar-02", model.miniParSensor({ ...TRUTH, mac: OTHER_MAC })),
  );
  await serialBench.unplug("minipar-01");
  await wizard.reconnectForWrite(serialBench, "minipar-02");
  await expect(
    page.getByText(
      `The unit on the port reports serial ${OTHER_MAC}, but these coefficients belong to the device registered as ${SEEDED_MINIPAR_MAC}.`,
      { exact: false },
    ),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Write to device" })).toHaveCount(0);
  expect(serialBench.written("minipar-02")).not.toContain("cal_par_");

  await serialBench.unplug("minipar-02");
  serialBench.plug(unit);
  await wizard.reconnectForWrite(serialBench, "minipar-01");
  await wizard.expectUnitSerial(SEEDED_MINIPAR_MAC, SEEDED_MINIPAR_MAC);
  await wizard.write(1);
  await wizard.waitForPrompt("Keep both sensors in the same light for the check reading.");
  model.setLight(CHECK_PAR);
  await wizard.continue();
  await wizard.recordReference(model.referencePar);
  await wizard.finish();

  expect(serialBench.written("minipar-01")).toContain("get_cal_par\n");
  expect(relativeError(unit.stored.slope, TRUTH.slope)).toBeLessThan(0.01);
  expect(relativeError(unit.stored.intercept, TRUTH.intercept)).toBeLessThan(0.01);

  const fit = await new CalibrationApi(page.request).latestParFit(deviceId);
  expect(relativeError(unit.stored.slope, fit.slope)).toBeLessThan(WIRE_PRECISION);
  expect(relativeError(unit.stored.intercept, fit.intercept)).toBeLessThan(WIRE_PRECISION);

  await wizard.openCalibrationTab("[Seed] MiniPAR Sensor 01");
  await expect.poll(() => wizard.approvedSessions(MINIPAR_PAR_PROCEDURE)).toBe(sessionsBefore + 1);
});
