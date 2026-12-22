import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocalClock } from "~/features/home/hooks/use-local-clock";
import { useReadingsToday } from "~/features/recent-measurements/hooks/use-readings-today";

const phone = vi.hoisted(() => ({
  front: (): void => undefined,
  days: [] as { from: string; to: string }[],
}));
vi.mock("react-native", () => ({
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      phone.front = () => listener("active");
      return { remove: () => undefined };
    },
  },
}));
vi.mock("~/shared/db/measurements-storage", () => ({
  getMeasurementsOfDay: ({ from, to }: { from: Date; to: Date }) => {
    phone.days.push({ from: from.toISOString(), to: to.toISOString() });
    return Promise.resolve([]);
  },
}));

const home = () =>
  renderHook(
    () => {
      const now = useLocalClock(true);
      return { day: now.toDateString(), ...useReadingsToday(now) };
    },
    {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
      ),
    },
  );
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  phone.days = [];
  vi.stubEnv("TZ", "Europe/Amsterdam");
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("the day on Home", () => {
  it("changes for the clock and the readings together at midnight", async () => {
    vi.setSystemTime("2026-06-10T21:59:30.000Z");
    const { result } = home();
    await pass(0);
    expect(result.current.day).toBe("Wed Jun 10 2026");
    expect(phone.days.at(-1)).toEqual({
      from: "2026-06-09T22:00:00.000Z",
      to: "2026-06-10T22:00:00.000Z",
    });

    await pass(30_000);
    expect(result.current.day).toBe("Thu Jun 11 2026");
    expect(phone.days.at(-1)?.from).toBe("2026-06-10T22:00:00.000Z");
  });

  it("follows the phone to another time zone when the app comes back", async () => {
    vi.setSystemTime("2026-06-11T04:00:00.000Z");
    const { result } = home();
    await pass(0);
    expect(result.current.day).toBe("Thu Jun 11 2026");

    vi.stubEnv("TZ", "America/Los_Angeles");
    act(() => phone.front());
    await pass(0);

    expect(result.current.day).toBe("Wed Jun 10 2026");
    expect(phone.days.at(-1)).toEqual({
      from: "2026-06-10T07:00:00.000Z",
      to: "2026-06-11T07:00:00.000Z",
    });
  });

  it("is as long as the day the clock changes on", async () => {
    vi.setSystemTime("2026-10-25T12:00:00.000Z");
    home();
    await pass(0);
    expect(phone.days.at(-1)).toEqual({
      from: "2026-10-24T22:00:00.000Z",
      to: "2026-10-25T23:00:00.000Z",
    });
  });
});
