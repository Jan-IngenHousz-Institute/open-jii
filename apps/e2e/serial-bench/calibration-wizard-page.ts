import type { Locator, Page } from "@playwright/test";

import { expect } from "../fixtures.ts";
import { dismissCookieBanner, locale } from "../helpers.ts";
import type { SerialBench } from "./serial-bench.ts";

const PROMPT_TIMEOUT_MS = 30_000;
/** A procedure that runs unattended, such as fifty sweep points read off a tool board. */
const CAPTURE_TIMEOUT_MS = 120_000;
const REFERENCE_PROMPT = "Enter the PAR value shown by the reference sensor";
const RAIL_LABEL = "This session";
const BENCH_HEADING = "Bench instruments";
/** Everything but the session rail, which lists every step's words from the moment a procedure is picked. */
const OUTSIDE_RAIL = `xpath=//*[not(ancestor-or-self::aside[@aria-label="${RAIL_LABEL}"])]`;

/** The calibration wizard as an operator at the bench sees it. */
export class CalibrationWizardPage {
  constructor(private readonly page: Page) {}

  /** Opens the device's Calibration tab, where its bench sessions are listed, and returns the device's id. */
  async openCalibrationTab(deviceName: string): Promise<string> {
    await this.page.goto(`/${locale}/platform/devices`);
    await dismissCookieBanner(this.page);

    // The device overview page logs a hydration error, so the tab is opened by its address.
    const devicePath = await this.page.getByRole("link", { name: deviceName }).getAttribute("href");
    if (devicePath === null) {
      throw new Error(`${deviceName} has no link on the device list`);
    }
    await this.page.goto(`${devicePath}/calibration`);

    return devicePath.slice(devicePath.lastIndexOf("/") + 1);
  }

  /**
   * How many approved bench sessions of this procedure the open Calibration tab lists. It
   * counts once the list names a session of the procedure, which the seed guarantees, so a
   * list still loading is never read as empty.
   */
  async approvedSessions(procedure: RegExp): Promise<number> {
    const card = this.page
      .locator("div")
      .filter({ has: this.page.getByText("Bench sessions", { exact: true }) })
      .filter({ has: this.page.getByRole("list") })
      .last();
    const sessions = card.getByRole("listitem").getByRole("button", { name: procedure });
    await expect(sessions.first()).toBeVisible({ timeout: PROMPT_TIMEOUT_MS });

    return sessions.filter({ hasText: "Approved" }).count();
  }

  /**
   * Once an unattended capture has been computed, approves the run for a family the platform
   * cannot write to and finishes on the record.
   */
  async approveOnRecord(blocks: number): Promise<void> {
    await expect(this.page.getByText("Quality gates passed")).toHaveCount(blocks, {
      timeout: CAPTURE_TIMEOUT_MS,
    });
    await this.page.getByRole("button", { name: "Approve" }).click();
    await this.page.getByRole("button", { name: "Finish without writing" }).click();
    await expect(
      this.page.getByText(
        "The calibration is in force on record. The platform cannot write coefficients to this device family.",
      ),
    ).toBeVisible();
  }

  /**
   * Closes a session finished on the record, which rests the bench and releases its ports
   * before the tab's overview returns.
   */
  async closeOnRecord(): Promise<void> {
    await this.page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(this.page.getByRole("button", { name: "Calibrate" })).toBeVisible({
      timeout: PROMPT_TIMEOUT_MS,
    });
  }

  /** Opens the wizard from the Calibration tab and picks the procedure. */
  async start(procedure: RegExp): Promise<void> {
    await this.page.getByRole("button", { name: "Calibrate" }).click();
    await this.page.getByRole("radio", { name: procedure }).check();
    await this.continue();
  }

  /** Picks the unit in the port chooser, waits for the wizard to name it and moves on. */
  async connect(bench: SerialBench, unitId: string): Promise<void> {
    await this.connectDevice(bench, unitId);
    await this.continue();
  }

  /** Picks the unit in the port chooser and waits for the wizard to name it. */
  async connectDevice(bench: SerialBench, unitId: string): Promise<void> {
    bench.choose(unitId);
    await this.page.getByRole("button", { name: "Connect device" }).click();
    await expect(this.page.getByText(/Connected to/)).toBeVisible({ timeout: 15_000 });
  }

  /** The Connect step's row for one bench role, titled with the role's name. */
  benchRole(role: string): Locator {
    return this.page
      .getByRole("list", { name: BENCH_HEADING })
      .getByRole("listitem")
      .filter({ has: this.page.getByText(role, { exact: true }) });
  }

  /** Picks the unit for a bench role in the port chooser and waits for the role to be named connected. */
  async connectRole(bench: SerialBench, unitId: string, role: string): Promise<void> {
    bench.choose(unitId);
    const row = this.benchRole(role);
    await row.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(row.getByText(/^Connected/)).toBeVisible({ timeout: 15_000 });
  }

  /** Waits for an operator prompt in the step panel, where it shows once its step is reached. */
  async waitForPrompt(prompt: string | RegExp): Promise<void> {
    // The scope filters nothing under a label the rail does not carry, so a renamed rail fails here.
    await expect(
      this.page.getByRole("complementary", { name: RAIL_LABEL, exact: true }),
    ).toBeVisible();
    const inStepPanel = this.page.getByText(prompt).and(this.page.locator(OUTSIDE_RAIL));
    await expect(inStepPanel.first()).toBeVisible({ timeout: PROMPT_TIMEOUT_MS });
  }

  async acknowledge(prompt: string | RegExp): Promise<void> {
    await this.waitForPrompt(prompt);
    await this.continue();
  }

  /** Types what the reference sensor shows, then keeps the reading the unit took. */
  async recordReference(value: number): Promise<void> {
    await this.typeReference(value);
    await this.page
      .getByRole("button", { name: "Keep", exact: true })
      .click({ timeout: PROMPT_TIMEOUT_MS });
  }

  async typeReference(value: number): Promise<void> {
    await this.waitForPrompt(REFERENCE_PROMPT);
    await this.page.getByLabel("Value").fill(String(value));
    await this.page.getByRole("button", { name: "Record", exact: true }).click();
  }

  /** Approves the computed run, which opens the Write step. */
  async approve(blocks: number): Promise<void> {
    await expect(this.page.getByText("Quality gates passed")).toHaveCount(blocks, {
      timeout: 60_000,
    });
    await this.page.getByRole("button", { name: "Approve" }).click();
  }

  /** The Write step names the serial the device is registered as and the one the unit reports. */
  async expectUnitSerial(registered: string, reported: string): Promise<void> {
    await expect(this.page.getByText(`Registered as ${registered}`)).toBeVisible();
    await expect(
      this.page.getByText(`The unit on the port reports serial ${reported}.`),
    ).toBeVisible();
  }

  /** Reconnect on the Write step, picking the unit in the port chooser. */
  async reconnectForWrite(bench: SerialBench, unitId: string): Promise<void> {
    bench.choose(unitId);
    await this.page.getByRole("button", { name: "Reconnect the device" }).click();
  }

  /** Writes to the unit, confirming the device it names, and waits for every block to read back. */
  async write(blocks: number): Promise<void> {
    await this.page.getByRole("button", { name: "Write to device" }).click();
    await this.page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Write", exact: true })
      .click();
    await expect(this.page.getByText("written and confirmed")).toHaveCount(blocks, {
      timeout: 60_000,
    });
  }

  /** Waits for Review to reject every block for one reason, offering a new run instead of approval. */
  async expectRejected(blocks: number, reason: string | RegExp): Promise<void> {
    await expect(this.page.getByText("Quality gates failed")).toHaveCount(blocks, {
      timeout: 60_000,
    });
    await expect(this.page.getByText("Rejected", { exact: true })).toHaveCount(blocks);
    await expect(this.page.getByText(reason).first()).toBeVisible();
    await expect(this.page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
    await expect(this.page.getByRole("button", { name: "Run again", exact: true })).toBeVisible();
  }

  async finish(): Promise<void> {
    await this.page.getByRole("button", { name: "Close" }).click({ timeout: PROMPT_TIMEOUT_MS });
    await expect(
      this.page.getByText("The calibration is in force and confirmed on the device."),
    ).toBeVisible();
  }

  async continue(): Promise<void> {
    await this.page.getByRole("button", { name: "Continue", exact: true }).click();
  }
}
