import { expect } from "../fixtures.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import { CalibrationApi } from "../serial-bench/calibration-api.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MultispeqConsole } from "../serial-bench/multispeq-console.ts";
import { MULTISPEQ_SPAD_PROCEDURE } from "../serial-bench/seeded-procedures.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(300_000);

const MULTISPEQ = "[Seed] MultispeQ Handheld 01";

/** The first four bytes of the address the seed registers this unit under. */
const IDENTITY = { deviceId: 0x0a1b2c3d, batteryPercent: 87 };

/** The SPAD printed on each panel the procedure reads, in its order, and on the panel the gain is set on. */
const READ_PANELS = new Map([
  [2, 4.6],
  [3, 11.9],
  [4, 19.4],
  [6, 27.8],
  [7, 35.2],
  [8, 41.7],
  [10, 55.6],
  [11, 62.4],
  [12, 70.1],
]);
const GAIN_PANEL = 9;
const GAIN_PANEL_SPAD = 48.3;

/** How this unit truly reads the cards; the fit has to find it from the panels alone. */
const TRUTH = { offset: -40, scale: 85 };
const ENVELOPE_SERIAL = "SPAD-2026-0117";
/** The fit searches the offset in these steps for the best r², which can land one step off. */
const OFFSET_STEP = 10;

function relativeError(actual: number, expected: number): number {
  return Math.abs(actual / expected - 1);
}

test("runs the seeded MultispeQ SPAD calibration on the chlorophyll cards from Connect to a verified write", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2890);
  const cards = model.chlorophyllCards(
    new Map([...READ_PANELS, [GAIN_PANEL, GAIN_PANEL_SPAD]]),
    TRUTH,
  );
  const unit = new MultispeqConsole("multispeq-01", model.ledPanel(new Map()), IDENTITY, cards, {
    isMemoryErased: true,
  });
  serialBench.plug(unit);
  const wizard = new CalibrationWizardPage(page);
  const api = new CalibrationApi(page.request);

  const deviceId = await wizard.openCalibrationTab(MULTISPEQ);
  const definitionId = await api.definitionId(MULTISPEQ_SPAD_PROCEDURE);
  const approvedBefore = await api.approvedRuns(deviceId, definitionId);
  await wizard.start(MULTISPEQ_SPAD_PROCEDURE);
  await wizard.connectDevice(serialBench, "multispeq-01");
  await expect(page.getByText(/^This unit reports serial /)).toHaveCount(0);
  await wizard.continue();

  await wizard.acknowledge(/Have the cards' envelope at hand/);
  await wizard.recordValue("Enter the serial printed on the cards' envelope", ENVELOPE_SERIAL);

  await wizard.waitForPrompt(`Clamp panel ${String(GAIN_PANEL)} of the cards`);
  cards.clamp(GAIN_PANEL);
  await wizard.continue();
  await wizard.keep();

  for (const [panel, spad] of READ_PANELS) {
    await wizard.waitForPrompt(`Clamp panel ${String(panel)} of the cards`);
    cards.clamp(panel);
    await wizard.continue();
    await wizard.recordValue(`Enter the SPAD value printed on panel ${String(panel)}`, spad);
  }

  await wizard.approveAndWrite(1);
  await wizard.finish();

  const written = serialBench.written("multispeq-01");
  expect(written).toContain("setCalTime+5+");
  expect(written).not.toContain("upgrade");
  // The unit holds what the run fitted, and the fit is near how the unit truly reads.
  const held = unit.storedSpad;
  const fit = await api.latestSpadFit(deviceId);
  expect(held.offset).toBe(fit.offset);
  expect(held.scale).toBeCloseTo(fit.scale, 4);
  expect(held.yint).toBeCloseTo(fit.yint, 4);
  expect(Math.abs(fit.offset - TRUTH.offset)).toBeLessThanOrEqual(OFFSET_STEP);
  expect(relativeError(fit.scale, TRUTH.scale)).toBeLessThan(0.005);
  expect(Math.abs(fit.yint - GAIN_PANEL_SPAD)).toBeLessThan(0.05);

  await wizard.openCalibrationTab(MULTISPEQ);
  await expect.poll(() => api.approvedRuns(deviceId, definitionId)).toBe(approvedBefore + 1);
  const exported = await wizard.exportLatestApproved(MULTISPEQ_SPAD_PROCEDURE);

  expect(exported).toMatchObject({
    calibration: { id: definitionId, version: expect.any(Number) },
    readings: { card_envelope: [{ serial: ENVELOPE_SERIAL }] },
  });
  for (const [panel, spad] of READ_PANELS) {
    expect(exported, `panel ${String(panel)}`).toMatchObject({
      readings: {
        [`panel_${String(panel)}`]: [
          { spad_ref: spad, spad: expect.stringContaining('"absorbance"') },
        ],
      },
    });
  }
});
