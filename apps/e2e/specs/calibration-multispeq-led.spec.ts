import { expect } from "../fixtures.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { LedTruth } from "../serial-bench/bench-model.ts";
import { CalibrationApi } from "../serial-bench/calibration-api.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MultispeqConsole } from "../serial-bench/multispeq-console.ts";
import { MULTISPEQ_LED_PROCEDURE } from "../serial-bench/seeded-procedures.ts";
import { ToolBoardConsole } from "../serial-bench/tool-board-console.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(240_000);

const MULTISPEQ = "[Seed] MultispeQ Handheld 01";

/**
 * The seeded procedure's LEDs on the channels it reads them on. Each starts to emit below the
 * first level its sweep sets, so every point lies on the line.
 */
const LEDS = new Map<number, LedTruth>([
  [1, { channel: 3, slope: 0.21, intercept: -9.4 }],
  [2, { channel: 9, slope: 0.137, intercept: -5.2 }],
  [3, { channel: 7, slope: 0.172, intercept: -12.9 }],
  [4, { channel: 1, slope: 0.094, intercept: -7.5 }],
  [5, { channel: 5, slope: 0.058, intercept: -11.6 }],
]);

/** The firmware prints four bytes of the unit's address: the first four of the one the seed registers. */
const IDENTITY = { deviceId: 0x0a1b2c3d, batteryPercent: 87 };

function relativeError(actual: number, expected: number): number {
  return Math.abs(actual / expected - 1);
}

test("runs the seeded MultispeQ LED calibration on the tool board from Connect to Done", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2884);
  const leds = model.ledPanel(LEDS);
  const board = new ToolBoardConsole("tool-board", leds);
  serialBench.plug(new MultispeqConsole("multispeq-01", leds, IDENTITY));
  serialBench.plug(board);
  const wizard = new CalibrationWizardPage(page);
  const api = new CalibrationApi(page.request);

  const deviceId = await wizard.openCalibrationTab(MULTISPEQ);
  const definitionId = await api.definitionId(MULTISPEQ_LED_PROCEDURE);
  const approvedBefore = await api.approvedRuns(deviceId, definitionId);
  await wizard.start(MULTISPEQ_LED_PROCEDURE);
  await wizard.connectDevice(serialBench, "multispeq-01");
  await expect(page.getByText(/^This unit reports serial /)).toHaveCount(0);
  await wizard.connectRole(serialBench, "tool-board", "calitool");
  await wizard.continue();

  await wizard.acknowledge(/Seat the sensor on the tool board/);
  await wizard.approveOnRecord(LEDS.size);
  await wizard.closeOnRecord();

  const toBoard = serialBench.written("tool-board");
  const firstMeasure = toBoard.indexOf("measure\r");
  expect(firstMeasure).toBeGreaterThan(0);
  expect(toBoard.slice(0, firstMeasure)).toContain("setled 0\r");
  expect(board.state).toMatchObject({ gain: 1, atime: 200, astep: 200 });

  for (const [led, truth] of LEDS) {
    const fit = await api.latestFit(deviceId, `led${String(led)}`);
    expect(relativeError(fit.slope, truth.slope * board.countsPerBasicCount)).toBeLessThan(0.01);
    expect(relativeError(fit.intercept, truth.intercept * board.countsPerBasicCount)).toBeLessThan(
      0.01,
    );
    expect(leds.level(led)).toBe(0);
  }

  await wizard.openCalibrationTab(MULTISPEQ);
  await expect
    .poll(() => wizard.approvedSessions(MULTISPEQ_LED_PROCEDURE))
    .toBe(approvedBefore + 1);
});
