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

vi.mock("~/shared/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

beforeEach(() => {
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
              totalMs: 810,
              pulseMs: 60,
              waitMs: 750,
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
    expect(screen.getByText("measurementFlow:measurementNode.scanning.partial")).toBeTruthy();
    expect(
      screen.getByText("measurementFlow:measurementNode.scanning.interactionTitle"),
    ).toBeTruthy();
  });
  it("keeps the original round start when the first scanner finishes", () => {
    const first = {
      device: { id: "a", name: "A", type: "usb" as const },
      status: "scanning" as const,
      startedAt: Date.now() - 4000,
    };
    const second = {
      ...first,
      device: { ...first.device, id: "b", name: "B" },
      startedAt: Date.now() - 1000,
    };
    const { rerender } = render(<ScanningState deviceStates={[first, second]} />);
    expect(screen.getByText("4s")).toBeTruthy();
    rerender(<ScanningState deviceStates={[{ ...first, status: "done" }, second]} />);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByText("6s")).toBeTruthy();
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
