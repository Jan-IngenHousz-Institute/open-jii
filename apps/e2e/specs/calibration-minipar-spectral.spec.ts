import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";
import { BENCH_FILTERS } from "../serial-bench/optical-filter.ts";
import {
  MINIPAR_SPECTRAL_PROCEDURE,
  SEEDED_MINIPAR_MAC,
} from "../serial-bench/seeded-procedures.ts";
import { SpectralSweep } from "../serial-bench/spectral-sweep.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(180_000);

const TRUTH: MiniParTruth = {
  slope: 1,
  intercept: -2.5,
  channelCoefficients: [
    0.0016, 0.0012, 0.0015, 0.0014, 0.0013, 0.0017, 0.0011, 0.0015, 0.0014, 0.0013,
  ],
  mac: SEEDED_MINIPAR_MAC,
};

/** The seeded sweep: the bare lamp, its ten filters and the dark cap. */
const SWEEP = new SpectralSweep(BENCH_FILTERS);

const ILL_CONDITIONED = "The channel readings move too closely together: condition number";

test("rejects the seeded manual MiniPAR spectral calibration at Review for conditioning", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2882);
  serialBench.plug(new MiniParConsole("minipar-01", model.miniParSensor(TRUTH)));
  const wizard = new CalibrationWizardPage(page);

  await wizard.openCalibrationTab("[Seed] MiniPAR Sensor 01");
  await wizard.start(MINIPAR_SPECTRAL_PROCEDURE);
  await wizard.connect(serialBench, "minipar-01");

  await wizard.acknowledge(/so both see the same light through the same filter/);
  for (const cover of SWEEP.covers) {
    await SWEEP.coverAndRecord(wizard, model, cover);
  }

  await wizard.expectRejected(2, ILL_CONDITIONED);
});
