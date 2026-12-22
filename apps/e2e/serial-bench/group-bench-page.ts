import type { Locator, Page } from "@playwright/test";

import { expect } from "../fixtures.ts";
import { dismissCookieBanner, locale } from "../helpers.ts";
import type { SerialBench } from "./serial-bench.ts";

const IDENTIFY_TIMEOUT_MS = 15_000;

/** A group's Bench tab as a bench operator who manages the group sees it. */
export class GroupBenchPage {
  constructor(private readonly page: Page) {}

  async open(groupId: string): Promise<void> {
    await this.page.goto(`/${locale}/platform/devices/groups/${groupId}/bench`);
    await dismissCookieBanner(this.page);
    await expect(this.page.getByRole("button", { name: "Connect a device" })).toBeVisible();
  }

  /** Picks the unit in the browser's serial list, as one pick of Connect a device. */
  async connect(bench: SerialBench, unitId: string): Promise<void> {
    bench.choose(unitId);
    await this.page.getByRole("button", { name: "Connect a device" }).click();
  }

  /** A member's row in the Members list. */
  member(name: string): Locator {
    return this.page
      .getByRole("list", { name: "Members" })
      .getByRole("listitem")
      .filter({ has: this.page.getByText(name, { exact: true }) });
  }

  /** The row of a unit that counts as no member yet, found by what it reported. */
  unit(reported: string | RegExp): Locator {
    return this.page
      .getByRole("list", { name: "Units not matched" })
      .getByRole("listitem")
      .filter({ hasText: reported });
  }

  async expectOnComputer(name: string, link: "USB" | "Bluetooth"): Promise<void> {
    const row = this.member(name);
    await expect(row.getByText("On this computer", { exact: true })).toBeVisible({
      timeout: IDENTIFY_TIMEOUT_MS,
    });
    await expect(row.getByText(link, { exact: true })).toBeVisible();
  }

  async expectNotOnComputer(name: string): Promise<void> {
    await expect(this.member(name).getByText("Not on this computer")).toBeVisible();
  }
}
