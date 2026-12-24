import { expect } from "../fixtures.ts";
import { AmbitConsole } from "../serial-bench/ambit-console.ts";
import type { AmbitTruth } from "../serial-bench/ambit-console.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { CalibrationWizardPage } from "../serial-bench/calibration-wizard-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";
import { AMBIT_FACTORY_PROCEDURE } from "../serial-bench/seeded-procedures.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Calibration specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(120_000);

/**
 * The seeded Ambit, with the MAC its device record is registered under. The unit reports the
 * MAC only in its boot dump, its INFO reply and as `sensor_id` in every measurement trace, and
 * connecting reads none of them.
 */
const AMBIT: AmbitTruth = {
  mac: "A0:B1:C2:D3:E4:F5",
  parGain: 1.1893,
  darkBaseline: [120, 80, 15, 22, 9, 4],
};

/** A reference is already calibrated, so it holds its own true line and reads the light as it is. */
const PAR_REFERENCE: MiniParTruth = {
  slope: 0.9712,
  intercept: -0.85,
  channelCoefficients: [
    0.0016, 0.0012, 0.0015, 0.0014, 0.0013, 0.0017, 0.0011, 0.0015, 0.0014, 0.0013,
  ],
  mac: "A4:CF:12:6B:3E:02",
};

const EMISSION_REFERENCE: MiniParTruth = {
  slope: 1.0241,
  intercept: -1.32,
  channelCoefficients: [
    0.0015, 0.0013, 0.0014, 0.0016, 0.0012, 0.0015, 0.0013, 0.0014, 0.0016, 0.0012,
  ],
  mac: "A4:CF:12:6B:3E:03",
};

/** What every bench candidate writes to a port before the MiniPAR reference names itself. */
const PROBED_IN_ORDER = /^\*IDN\?\n\*IDN\?\nhello\nget_name\n/;

// The lamp supply has no simulator until its source is named, so the run cannot start and
// this spec ends with the lamp's role still waiting.
test("connects the Ambit and both reference MiniPARs for the seeded Ambit factory calibration", async ({
  page,
  serialBench,
}) => {
  const model = new BenchModel(2883);
  serialBench.plug(new AmbitConsole("ambit-01", model, AMBIT, { startsOnOpen: true }));
  serialBench.plug(
    new MiniParConsole("par-ref", model.miniParSensor(PAR_REFERENCE), PAR_REFERENCE, "Par_REF"),
  );
  serialBench.plug(
    new MiniParConsole(
      "emit-ref",
      model.miniParSensor(EMISSION_REFERENCE),
      EMISSION_REFERENCE,
      "Emit_LED",
    ),
  );
  const wizard = new CalibrationWizardPage(page);

  await wizard.openCalibrationTab("[Seed] Ambit 1");
  await wizard.start(AMBIT_FACTORY_PROCEDURE);
  await wizard.connectDevice(serialBench, "ambit-01");
  await expect(page.getByText(/^Expected an? \w+ device but/)).toHaveCount(0);
  // Its hello names no serial, so the wizard can neither confirm nor refuse the unit.
  await expect(page.getByText("did not report a serial number")).toBeVisible();
  await expect(page.getByText(/^This unit reports serial /)).toHaveCount(0);

  await wizard.connectRole(serialBench, "par-ref", "par_ref");
  await wizard.connectRole(serialBench, "emit-ref", "emit_ref");
  await expect(wizard.benchRole("par_ref")).toContainText("minipar-reference");
  await expect(wizard.benchRole("emit_ref")).toContainText("minipar-reference");
  expect(serialBench.written("par-ref")).toMatch(PROBED_IN_ORDER);
  expect(serialBench.written("emit-ref")).toMatch(PROBED_IN_ORDER);

  const lamp = wizard.benchRole("lamp");
  await expect(lamp.getByText("Identifies itself as KIPRIM")).toBeVisible();
  await expect(lamp.getByRole("button", { name: "Connect", exact: true })).toBeEnabled();
  await expect(page.getByText(/before continuing\.\s+lamp$/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeDisabled();
});
