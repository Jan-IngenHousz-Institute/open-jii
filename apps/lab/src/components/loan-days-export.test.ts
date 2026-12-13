// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { downloadLoanDays } from "../modules/equipment/presentation/loan-days.functions.ts";
import { LoanDaysExport } from "./loan-days-export.tsx";

vi.mock("../modules/equipment/presentation/loan-days.functions.ts", () => ({
  downloadLoanDays: vi.fn(),
}));
let root: Root;
let host: HTMLDivElement;
const downloads: { filename: string; href: string }[] = [];
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:loan-days-fixture");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    downloads.push({ filename: this.download, href: this.href });
  });
  await act(async () => root.render(h(LoanDaysExport)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  downloads.length = 0;
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
async function dates(start: string, end: string) {
  for (const [name, value] of [
    ["start", start],
    ["end", end],
  ]) {
    const input = host.querySelector(`#loan-days-${name}`);
    if (!(input instanceof HTMLInputElement)) throw new Error("Date input missing");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}
async function submit() {
  await act(async () => {
    host
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}
it("downloads the selected period with UTC in its filename and visible counting definitions", async () => {
  vi.mocked(downloadLoanDays).mockResolvedValue("project,instrument_type,units,loans,loan_days\n");
  await dates("2028-03-01", "2028-03-10");
  await submit();
  expect(downloadLoanDays).toHaveBeenCalledWith({
    data: { start: "2028-03-01", end: "2028-03-10" },
  });
  expect(downloads).toEqual([
    {
      filename: "loan-days_2028-03-01_2028-03-10_UTC.csv",
      href: "blob:loan-days-fixture",
    },
  ]);
  expect(host.querySelector("output")?.textContent).toContain(
    "2028-03-01 through 2028-03-10 (UTC)",
  );
  expect(host.textContent).toContain("All dates are UTC calendar dates");
  expect(host.textContent).toContain("one unit and two loans");
  expect(host.textContent).toContain("(no project)");
  expect(host.textContent).toContain(
    "For open loans, periods ending in the future include days that have not happened yet.",
  );
});
it("keeps invalid periods and server errors visible without downloading a file", async () => {
  await dates("2028-03-10", "2028-03-01");
  await submit();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    "End date must be on or after start date",
  );
  expect(downloadLoanDays).not.toHaveBeenCalled();
  vi.mocked(downloadLoanDays).mockRejectedValue(new Error("admin access is required"));
  await dates("2028-03-01", "2028-03-10");
  await submit();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("admin access is required");
  expect(downloads).toEqual([]);
  expect(host.querySelector("output")).toBeNull();
});
