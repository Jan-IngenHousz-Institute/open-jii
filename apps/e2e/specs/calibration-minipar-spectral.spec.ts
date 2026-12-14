import { expect } from "../fixtures.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(180_000);

const PROCEDURE = /MiniPAR spectral PAR calibration, manual bench/;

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

/** The seeded check after the write covers three of the sweep's points again. */
const CHECK = ["no filter", "filter e004", "the dark cap"];

function relativeError(actual: number, expected: number): number {
  return Math.abs(actual / expected - 1);
}

async function coverAndRecord(
  wizard: CalibrationWizardPage,
  model: BenchModel,
  cover: string,
): Promise<void> {
  const point = SWEEP.find((candidate) => candidate.cover === cover);
  if (point === undefined) {
    throw new Error(`The sweep has no point for ${cover}`);
  }

  await wizard.waitForPrompt(`Cover both sensors with ${cover}, then wait`);
  model.setLight(point.par, point.spectrum);
  await wizard.continue();
  await wizard.recordReference(model.referencePar);
}

test("runs the seeded manual MiniPAR spectral PAR calibration from Connect to Done", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2882);
  const unit = new MiniParConsole("minipar-01", model.miniParSensor(TRUTH));
  serialBench.plug(unit);
  const wizard = new CalibrationWizardPage(page);

  await wizard.openCalibrationTab("[Seed] MiniPAR Sensor 01");
  const sessionsBefore = await wizard.approvedSessions(PROCEDURE);
  await wizard.start(PROCEDURE);
  await wizard.connect(serialBench, "minipar-01");

  await wizard.acknowledge(/so both see the same light through the same filter/);
  for (const point of SWEEP) {
    await coverAndRecord(wizard, model, point.cover);
  }

  await wizard.approveAndWrite(2);
  for (const cover of CHECK) {
    await coverAndRecord(wizard, model, cover);
  }
  await wizard.finish();

  const written = serialBench.written("minipar-01");
  expect(written).toContain("get_spec_coeff\n");
  expect(written).toContain("get_cal_par\n");

  // par = slope * sum(coefficient * channel) + intercept, and the run writes a slope of 1.
  const stored = unit.stored;
  const fitted = TRUTH.channelCoefficients.map((coefficient, channel) => ({
    held: stored.channelCoefficients[channel] ?? Number.NaN,
    truth: TRUTH.slope * coefficient,
  }));
  for (const { held, truth } of fitted) {
    expect(relativeError(held, truth)).toBeLessThan(0.01);
  }
  expect(stored.slope).toBe(1);
  expect(relativeError(stored.intercept, TRUTH.intercept)).toBeLessThan(0.01);

  await wizard.openCalibrationTab("[Seed] MiniPAR Sensor 01");
  await expect.poll(() => wizard.approvedSessions(PROCEDURE)).toBe(sessionsBefore + 1);
});
