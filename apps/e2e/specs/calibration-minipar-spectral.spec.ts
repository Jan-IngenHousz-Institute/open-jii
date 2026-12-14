import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { CalibrationApi } from "../serial-bench/calibration-api.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";
import { BENCH_FILTERS } from "../serial-bench/optical-filter.ts";
import { SpectralSweep } from "../serial-bench/spectral-sweep.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(180_000);

// A copy made in the library carries the same name with a suffix such as " (copy)".
const PROCEDURE = /\[Seed\] MiniPAR spectral PAR calibration, manual bench(?! \()/;

const TRUTH: MiniParTruth = {
  slope: 1,
  intercept: -2.5,
  channelCoefficients: [
    0.0016, 0.0012, 0.0015, 0.0014, 0.0013, 0.0017, 0.0011, 0.0015, 0.0014, 0.0013,
  ],
};

/** The seeded sweep: the bare lamp, its ten filters and the dark cap. */
const SWEEP = new SpectralSweep(BENCH_FILTERS.slice(0, 10));

const COLLINEAR = "channel readings are too close to collinear to determine the coefficients";

test("rejects the seeded manual MiniPAR spectral calibration at Review for conditioning", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2882);
  serialBench.plug(new MiniParConsole("minipar-01", model.miniParSensor(TRUTH)));
  const wizard = new CalibrationWizardPage(page);

  const deviceId = await wizard.openCalibrationTab("[Seed] MiniPAR Sensor 01");
  await wizard.start(PROCEDURE);
  await wizard.connect(serialBench, "minipar-01");

  await wizard.acknowledge(/so both see the same light through the same filter/);
  for (const cover of SWEEP.covers) {
    await SWEEP.coverAndRecord(wizard, model, cover);
  }

  await wizard.expectRejected(2, COLLINEAR);

  const conditionNumber = await new CalibrationApi(page.request).latestConditionNumber(deviceId);
  console.log(`condition number, 11 sources: ${String(conditionNumber)}`);
});
