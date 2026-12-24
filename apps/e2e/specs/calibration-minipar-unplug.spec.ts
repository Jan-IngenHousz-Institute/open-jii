import { expect } from "../fixtures.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";
import { MINIPAR_PAR_PROCEDURE, SEEDED_MINIPAR_MAC } from "../serial-bench/seeded-procedures.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({
  video: "on",
  // The transport logs the read that fails when the unit is pulled; this spec pulls it on purpose.
  expectedBrowserErrors: [
    /^console\.error: Error reading from serial port: NetworkError: The device has been lost\.$/,
  ],
});
test.setTimeout(120_000);

const TRUTH: MiniParTruth = {
  slope: 0.96,
  intercept: -1.08,
  channelCoefficients: [
    0.0015, 0.0013, 0.0014, 0.0016, 0.0012, 0.0015, 0.0013, 0.0014, 0.0016, 0.0012,
  ],
  mac: SEEDED_MINIPAR_MAC,
};

test("unplugging the MiniPAR in the middle of a run stops it, says why and offers the run again once the unit is back", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2881);
  const unit = new MiniParConsole("minipar-01", model.miniParSensor(TRUTH));
  serialBench.plug(unit);
  const wizard = new CalibrationWizardPage(page);

  await wizard.openCalibrationTab("[Seed] MiniPAR Sensor 01");
  await wizard.start(MINIPAR_PAR_PROCEDURE);
  await wizard.connect(serialBench, "minipar-01");
  await wizard.acknowledge(/Place the MiniPAR next to the reference PAR sensor/);
  await wizard.waitForPrompt("Set up a first light level, then wait");
  model.setLight(400);
  await wizard.continue();
  await wizard.recordReference(model.referencePar);

  await wizard.waitForPrompt("Set up a second light level, then wait");
  model.setLight(800);
  await wizard.continue();
  await serialBench.unplug("minipar-01");
  await wizard.typeReference(model.referencePar);

  const stopped = page
    .getByRole("alert")
    .filter({ hasText: "The procedure stopped before completing." });
  await expect(stopped).toContainText("The device has been lost.", { timeout: 30_000 });
  await expect(page.getByText("Not connected yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reconnect the device" })).toBeEnabled();
  const runAgain = page.getByRole("button", { name: "Run again", exact: true });
  await expect(runAgain).toHaveCount(0);

  serialBench.plug(unit);
  await wizard.reconnect(serialBench, "minipar-01");
  await expect(runAgain).toBeEnabled({ timeout: 15_000 });
});
