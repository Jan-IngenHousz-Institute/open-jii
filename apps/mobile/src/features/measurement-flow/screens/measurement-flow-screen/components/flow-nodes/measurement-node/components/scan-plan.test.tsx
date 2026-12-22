import { render, screen } from "@testing-library/react-native";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScanTiming } from "~/features/connection/utils/plan-scan";

import { ScanPlan } from "./scan-plan";

const translate = vi.hoisted(() => vi.fn((key: string) => key));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: translate }),
}));

const KEY = "measurementFlow:measurementNode.scanning.";
const timing: ScanTiming = {
  totalMs: 810,
  pulseMs: 60,
  waitMs: 750,
  illuminationMs: 0,
  partial: false,
  clamp: false,
  verified: true,
};

beforeEach(() => translate.mockClear());

describe("ScanPlan", () => {
  it("shows nothing for a device without a readable schedule", () => {
    render(<ScanPlan timings={[]} />);
    render(<ScanPlan timings={[undefined]} />);
    expect(translate).not.toHaveBeenCalled();
  });

  it("shows the scheduled time and what it is made of", () => {
    render(<ScanPlan timings={[timing]} />);
    expect(translate).toHaveBeenCalledWith(`${KEY}scheduled`, { ms: 810 });
    expect(translate).toHaveBeenCalledWith(`${KEY}breakdown`, {
      pulse: 60,
      wait: 750,
      illumination: 0,
    });
    expect(screen.queryByText(`${KEY}partial`)).toBeNull();
    expect(screen.queryByText(`${KEY}unverified`)).toBeNull();
  });

  it("calls the time a subtotal when a wait is unknown", () => {
    render(<ScanPlan timings={[{ ...timing, partial: true }]} />);
    expect(translate).toHaveBeenCalledWith(`${KEY}subtotal`, { ms: 810 });
    expect(screen.getByText(`${KEY}partial`)).toBeTruthy();
  });

  it("calls the time a subtotal when one of the devices has no readable schedule", () => {
    render(<ScanPlan timings={[timing, undefined]} />);
    expect(translate).toHaveBeenCalledWith(`${KEY}subtotal`, { ms: 810 });
    expect(translate).not.toHaveBeenCalledWith(`${KEY}scheduled`, expect.anything());
    expect(screen.getByText(`${KEY}partial`)).toBeTruthy();
  });

  it("shows the longest of several devices and the doubt about any of them", () => {
    render(<ScanPlan timings={[timing, { ...timing, totalMs: 60, verified: false }]} />);
    expect(translate).toHaveBeenCalledWith(`${KEY}scheduled`, { ms: 810 });
    expect(screen.getByText(`${KEY}unverified`)).toBeTruthy();
  });
});
