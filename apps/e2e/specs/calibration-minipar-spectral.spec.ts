import { expect } from "../fixtures.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(180_000);

const TRUTH: MiniParTruth = {
  slope: 1,
  intercept: -2.5,
  channelCoefficients: [
    0.0016, 0.0012, 0.0015, 0.0014, 0.0013, 0.0017, 0.0011, 0.0015, 0.0014, 0.0013,
  ],
};

const BANDS = 10;
const FLAT = Array.from({ length: BANDS }, () => 1 / BANDS);

/** A filter passes one band strongly and the rest weakly, so every filter is its own spectrum. */
function passing(band: number): number[] {
  const weights = Array.from({ length: BANDS }, (_, index) => (index === band ? 0.5 : 0.05));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / total);
}

const FILTERS = ["e002", "e003", "e004", "e007", "e008", "e009", "e010", "e013", "e015", "e017"];

/** The seeded sweep's points in order, with the PAR and spectrum each one puts on the bench. */
const SWEEP: { cover: string; par: number; spectrum: number[] }[] = [
  { cover: "no filter", par: 300, spectrum: FLAT },
  ...FILTERS.map((filter, band) => ({
    cover: `filter ${filter}`,
    par: 120 + 10 * band,
    spectrum: passing(band),
  })),
  { cover: "the dark cap", par: 0, spectrum: FLAT },
];

test("runs the seeded manual MiniPAR spectral PAR calibration from Connect to Done", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2882);
  serialBench.plug(new MiniParConsole("minipar-01", model.miniParSensor(TRUTH)));
  const wizard = new CalibrationWizardPage(page);

  await wizard.open("[Seed] MiniPAR Sensor 01", /MiniPAR spectral PAR calibration, manual bench/);
  await wizard.connect(serialBench, "minipar-01");

  await wizard.acknowledge(/so both see the same light through the same filter/);
  for (const point of SWEEP) {
    await wizard.waitForPrompt(`Cover both sensors with ${point.cover}, then wait`);
    model.setLight(point.par, point.spectrum);
    await wizard.continue();
    await wizard.recordReference(model.referencePar);
  }

  await expect(page.getByText("spec_sweep: 12 rows captured")).toBeVisible({ timeout: 30_000 });
});
