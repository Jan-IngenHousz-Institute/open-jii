import type { Page } from "@playwright/test";

import { expect } from "../fixtures.ts";
import { locale } from "../helpers.ts";
import type { SerialBench } from "./serial-bench.ts";

const PROMPT_TIMEOUT_MS = 30_000;
const REFERENCE_PROMPT = "Enter the PAR value shown by the reference sensor";

/** The calibration wizard as an operator at the bench sees it. */
export class CalibrationWizardPage {
  constructor(private readonly page: Page) {}

  /** Opens the wizard from the device's Calibration tab and picks the procedure. */
  async open(deviceName: string, procedure: RegExp): Promise<void> {
    await this.page.goto(`/${locale}/platform/devices`);
    await this.dismissIfShown("Not now");

    // The device overview page logs a hydration error, so the tab is opened by its address.
    const devicePath = await this.page.getByRole("link", { name: deviceName }).getAttribute("href");
    if (devicePath === null) {
      throw new Error(`${deviceName} has no link on the device list`);
    }
    await this.page.goto(`${devicePath}/calibration`);
    await this.dismissIfShown("Reject all");

    await this.page.getByRole("button", { name: "Calibrate" }).click();
    await this.page.getByRole("radio", { name: procedure }).check();
    await this.continue();
  }

  /** Picks the unit in the port chooser and waits for the wizard to name it. */
  async connect(bench: SerialBench, unitId: string): Promise<void> {
    bench.choose(unitId);
    await this.page.getByRole("button", { name: "Connect device" }).click();
    await expect(this.page.getByText(/Connected to/)).toBeVisible({ timeout: 15_000 });
    await this.continue();
  }

  /** Waits for an operator prompt; the session rail repeats a step's text beside it. */
  async waitForPrompt(prompt: string | RegExp): Promise<void> {
    await expect(this.page.getByText(prompt).first()).toBeVisible({ timeout: PROMPT_TIMEOUT_MS });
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

  async continue(): Promise<void> {
    await this.page.getByRole("button", { name: "Continue", exact: true }).click();
  }

  /** The cookie banner and the passkey prompt arrive a moment after the page does. */
  private async dismissIfShown(button: string): Promise<void> {
    const dismiss = this.page.getByRole("button", { name: button });
    const isShown = await dismiss
      .waitFor({ state: "visible", timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    if (isShown) await dismiss.click();
  }
}
