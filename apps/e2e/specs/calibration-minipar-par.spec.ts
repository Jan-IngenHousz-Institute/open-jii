import { expect } from "../fixtures.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(120_000);

// A copy made in the library carries the same name with a suffix such as " (copy)".
const PROCEDURE = /\[Seed\] MiniPAR PAR calibration, manual bench(?! \()/;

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

const CHECK_PAR = 600;

function relativeError(actual: number, expected: number): number {
  return Math.abs(actual / expected - 1);
}

test("runs the seeded manual MiniPAR PAR calibration from Connect to Done", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2880);
  const unit = new MiniParConsole("minipar-01", model.miniParSensor(TRUTH));
  serialBench.plug(unit);
  const wizard = new CalibrationWizardPage(page);

  await wizard.openCalibrationTab("[Seed] MiniPAR Sensor 01");
  const sessionsBefore = await wizard.approvedSessions(PROCEDURE);
  await wizard.start(PROCEDURE);
  await wizard.connect(serialBench, "minipar-01");

  await wizard.acknowledge(/Place the MiniPAR next to the reference PAR sensor/);
  for (const [setup, par] of LIGHT_AT) {
    await wizard.waitForPrompt(`Set up ${setup}, then wait`);
    model.setLight(par);
    await wizard.continue();
    await wizard.recordReference(model.referencePar);
  }

  await wizard.approveAndWrite(1);
  await wizard.waitForPrompt("Keep both sensors in the same light for the check reading.");
  model.setLight(CHECK_PAR);
  await wizard.continue();
  await wizard.recordReference(model.referencePar);
  await wizard.finish();

  expect(serialBench.written("minipar-01")).toContain("get_cal_par\n");
  expect(relativeError(unit.stored.slope, TRUTH.slope)).toBeLessThan(0.01);
  expect(relativeError(unit.stored.intercept, TRUTH.intercept)).toBeLessThan(0.01);

  await wizard.openCalibrationTab("[Seed] MiniPAR Sensor 01");
  await expect.poll(() => wizard.approvedSessions(PROCEDURE)).toBe(sessionsBefore + 1);
});
