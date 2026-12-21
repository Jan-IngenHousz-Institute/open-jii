import { expect } from "../fixtures.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";
import { MINIPAR_PAR_PROCEDURE, SEEDED_MINIPAR_MAC } from "../serial-bench/seeded-procedures.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(120_000);

const TRUTH: MiniParTruth = {
  slope: 0.96,
  intercept: -1.08,
  channelCoefficients: [
    0.0015, 0.0013, 0.0014, 0.0016, 0.0012, 0.0015, 0.0013, 0.0014, 0.0016, 0.0012,
  ],
  mac: SEEDED_MINIPAR_MAC,
};

/** The first spectrometer command probes the chip again and prints that probe's line ahead of the refusal. */
const RETRY_PROBE_THEN_REFUSAL =
  /\[spectrometer-debug\] reason=legacy_cmd_retry [^\r]* result=UnknownAt0x39 init_ok=0\r\n\{"spectrometer":\{"error":"unsupported_device_at_0x39"\}\}\r\n/;

test("stops the manual MiniPAR PAR calibration on a unit whose spectrometer the firmware does not support", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2885);
  serialBench.plug(
    new MiniParConsole(
      "minipar-01",
      model.miniParSensor(TRUTH),
      TRUTH,
      "NoName",
      "ProbePendingAt0x39",
    ),
  );
  const wizard = new CalibrationWizardPage(page);

  await wizard.openCalibrationTab("[Seed] MiniPAR Sensor 01");
  await wizard.start(MINIPAR_PAR_PROCEDURE);
  await wizard.connect(serialBench, "minipar-01");
  await wizard.acknowledge(/Place the MiniPAR next to the reference PAR sensor/);
  await wizard.waitForPrompt("Set up a first light level, then wait");
  model.setLight(400);
  await wizard.continue();
  await wizard.typeReference(model.referencePar);

  const stopped = page
    .getByRole("alert")
    .filter({ hasText: "The procedure stopped before completing." });
  await expect(stopped).toContainText("MiniPAR replied unsupported_device_at_0x39", {
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: "Run again" })).toBeVisible();
  expect(serialBench.answered("minipar-01")).toMatch(RETRY_PROBE_THEN_REFUSAL);
});
