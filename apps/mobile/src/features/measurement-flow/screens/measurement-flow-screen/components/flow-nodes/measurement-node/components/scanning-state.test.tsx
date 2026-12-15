import { act, render, screen } from "@testing-library/react-native";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScanningState } from "./scanning-state";

vi.mock("~/shared/ui/hooks/use-theme", () => ({
  useTheme: () => ({
    classes: { text: "", textMuted: "" },
    colors: { brand: "#000" },
  }),
}));

const translate = vi.hoisted(() => vi.fn((key: string) => key));
vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: translate }),
}));

beforeEach(() => {
  translate.mockClear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ScanningState", () => {
  it("keeps counting while a clamp wait exceeds the scheduled subtotal", () => {
    render(
      <ScanningState
        deviceStates={[
          {
            device: { id: "a", name: "Probe", type: "usb" },
            status: "scanning",
            startedAt: Date.now() - 1000,
            timing: {
              totalMs: 5810,
              pulseMs: 60,
              waitMs: 750,
              illuminationMs: 5000,
              partial: true,
              clamp: true,
              verified: true,
            },
          },
        ]}
      />,
    );
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(translate).toHaveBeenCalledWith("measurementFlow:measurementNode.scanning.breakdown", {
      pulse: 60,
      wait: 750,
      illumination: 5000,
    });
    expect(screen.getByText("7s")).toBeTruthy();
    expect(screen.getByText("measurementFlow:measurementNode.scanning.partial")).toBeTruthy();
    expect(
      screen.getByText("measurementFlow:measurementNode.scanning.interactionTitle"),
    ).toBeTruthy();
  });
  it("keeps the original round start when the first scanner finishes", () => {
    const timing = {
      totalMs: 810,
      pulseMs: 60,
      waitMs: 750,
      illuminationMs: 0,
      partial: false,
      clamp: false,
      verified: true,
    };
    const first = {
      device: { id: "a", name: "A", type: "usb" as const },
      status: "scanning" as const,
      startedAt: Date.now() - 4000,
      timing,
      receiving: true,
    };
    const second = {
      ...first,
      device: { ...first.device, id: "b", name: "B" },
      startedAt: Date.now() - 1000,
      timing: { ...timing, partial: true, verified: false, totalMs: 60, waitMs: 0 },
      receiving: false,
    };
    const { rerender } = render(<ScanningState deviceStates={[first, second]} />);
    expect(screen.getByText("4s")).toBeTruthy();
    const status = (key: string) =>
      screen.queryAllByText("measurementFlow:measurementNode.scanning." + key);
    expect(status("scheduled")).toHaveLength(2);
    expect(status("subtotal")).toHaveLength(1);
    expect(status("receiving")).toHaveLength(2);
    expect(status("unverified")).toHaveLength(1);
    rerender(<ScanningState deviceStates={[{ ...first, status: "done" }, second]} />);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByText("6s")).toBeTruthy();
    expect(status("scheduled")).toHaveLength(0);
    expect(status("subtotal")).toHaveLength(2);
    expect(status("receiving")).toHaveLength(0);

    act(() => {
      vi.advanceTimersByTime(30000);
    });
    rerender(
      <ScanningState
        deviceStates={[
          { ...first, status: "done", startedAt: undefined },
          { ...second, startedAt: Date.now() },
        ]}
      />,
    );
    expect(screen.getByText("0s")).toBeTruthy();
    expect(translate).toHaveBeenCalledWith("measurementFlow:measurementNode.scanning.elapsed", {
      elapsed: "0 s",
    });
  });
  it("ticks the elapsed clock once a second from the scan start", () => {
    render(<ScanningState scanStartedAt={Date.now() - 5_000} />);

    expect(screen.getByText("5s")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.getByText("7s")).toBeTruthy();
  });

  it("reads the elapsed time at once when a scan starts after mount", () => {
    const { rerender } = render(<ScanningState />);
    expect(screen.getByText("0s")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    rerender(<ScanningState scanStartedAt={Date.now() - 3_000} />);

    expect(screen.getByText("3s")).toBeTruthy();
  });

  it("restarts the clock for a new scan", () => {
    const { rerender } = render(<ScanningState scanStartedAt={Date.now() - 20_000} />);
    expect(screen.getByText("20s")).toBeTruthy();

    rerender(<ScanningState scanStartedAt={Date.now()} />);
    expect(screen.getByText("0s")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText("1s")).toBeTruthy();
  });
});
