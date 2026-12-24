import { act, render, screen } from "@testing-library/react-native";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScanningState } from "./scanning-state";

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
    expect(screen.getByText("7s")).toBeTruthy();
    // The end is unknown, so nothing may promise one.
    expect(screen.queryByTestId("time-line")).toBeNull();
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
    expect(status("receiving")).toHaveLength(2);
    rerender(<ScanningState deviceStates={[{ ...first, status: "done" }, second]} />);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByText("6s")).toBeTruthy();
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
  it("shows how much of the scheduled time is over, and leaves the technical lines out", () => {
    render(
      <ScanningState
        deviceStates={[
          {
            device: { id: "a", name: "Probe", type: "usb" },
            status: "scanning",
            startedAt: Date.now() - 2000,
            timing: {
              totalMs: 5810,
              pulseMs: 60,
              waitMs: 750,
              illuminationMs: 5000,
              partial: false,
              clamp: false,
              verified: false,
            },
          },
        ]}
      />,
    );
    expect(screen.getByTestId("time-line")).toBeTruthy();
    expect(translate).toHaveBeenCalledWith(
      "measurementFlow:measurementNode.scanning.elapsedOfEstimate",
      { elapsed: "2s", estimate: "6s" },
    );
    for (const line of ["scheduled", "breakdown", "unverified"])
      expect(screen.queryByText("measurementFlow:measurementNode.scanning." + line)).toBeNull();
  });

  it("measures the line against the devices of this round only", () => {
    const timing = {
      totalMs: 60_000,
      pulseMs: 0,
      waitMs: 60_000,
      illuminationMs: 0,
      partial: false,
      clamp: false,
      verified: true,
    };
    render(
      <ScanningState
        deviceStates={[
          { device: { id: "a", name: "A", type: "usb" }, status: "done", timing },
          {
            device: { id: "b", name: "B", type: "usb" },
            status: "scanning",
            startedAt: Date.now() - 2000,
            timing: { ...timing, totalMs: 5000 },
          },
        ]}
      />,
    );
    expect(translate).toHaveBeenCalledWith(
      "measurementFlow:measurementNode.scanning.elapsedOfEstimate",
      { elapsed: "2s", estimate: "5s" },
    );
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

  it("says the reading is received only once the device sends it", () => {
    const receiving = "measurementFlow:measurementNode.scanning.receiving";
    const probe = {
      device: { id: "a", name: "Probe", type: "usb" as const },
      status: "scanning" as const,
      startedAt: Date.now(),
    };
    const { rerender } = render(<ScanningState deviceStates={[probe]} />);
    expect(screen.queryByText(receiving)).toBeNull();
    expect(screen.getAllByText("measurementFlow:measurementNode.scanning.measuring")).toHaveLength(
      1,
    );

    rerender(<ScanningState deviceStates={[{ ...probe, receiving: true }]} />);
    expect(screen.getByText(receiving)).toBeTruthy();
  });
});
