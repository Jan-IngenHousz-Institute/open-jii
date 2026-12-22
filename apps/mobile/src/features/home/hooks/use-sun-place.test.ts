import { act, renderHook, waitFor } from "@testing-library/react";
import * as Location from "expo-location";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSunPlace } from "~/features/home/hooks/use-sun-place";

vi.mock("react-native", () => ({
  AppState: { addEventListener: () => ({ remove: () => undefined }) },
}));
vi.mock("expo-location", () => ({
  getForegroundPermissionsAsync: vi.fn(),
  getLastKnownPositionAsync: vi.fn(),
  getCurrentPositionAsync: vi.fn(),
  requestForegroundPermissionsAsync: vi.fn(),
}));

const permission = (status: string) =>
  vi.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ status } as never);
const seenAt = (latitude: number, longitude: number) =>
  vi
    .mocked(Location.getLastKnownPositionAsync)
    .mockResolvedValue({ coords: { latitude, longitude } } as never);
const settled = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    timeZone: "America/Guayaquil",
  } as never);
});

describe("useSunPlace", () => {
  it("uses the time zone without permission, and never asks for it", async () => {
    permission("undetermined");
    const { result } = renderHook(() => useSunPlace(true));
    await settled();
    expect(result.current.latitude).toBeCloseTo(-2.2, 0);
    expect(result.current.longitude).toBeCloseTo(-79.8, 0);
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(Location.getLastKnownPositionAsync).not.toHaveBeenCalled();
  });

  it("starts with the time zone and takes the last known position when it is there", async () => {
    permission("granted");
    seenAt(51.97, 5.67);
    const { result } = renderHook(() => useSunPlace(true));
    expect(result.current.latitude).toBeCloseTo(-2.2, 0);
    await waitFor(() => expect(result.current).toEqual({ latitude: 51.97, longitude: 5.67 }));
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it("keeps the same place for a walk across the field, so the sun does not move again", async () => {
    permission("granted");
    seenAt(51.97, 5.67);
    const { result, rerender } = renderHook(({ on }) => useSunPlace(on), {
      initialProps: { on: true },
    });
    await settled();
    const first = result.current;
    seenAt(51.98, 5.69);
    rerender({ on: false });
    rerender({ on: true });
    await settled();
    expect(result.current).toBe(first);
    seenAt(52.4, 5.69);
    rerender({ on: false });
    rerender({ on: true });
    await settled();
    expect(result.current.latitude).toBe(52.4);
  });

  it("does not believe a position from before a long flight", async () => {
    permission("granted");
    vi.spyOn(Date.prototype, "getTimezoneOffset").mockReturnValue(-60);
    seenAt(37.42, -122.08);
    const { result } = renderHook(() => useSunPlace(true));
    await settled();
    expect(result.current.longitude).toBeCloseTo(-79.8, 0);
  });

  it("keeps the time zone when there is no known position or location fails", async () => {
    permission("granted");
    vi.mocked(Location.getLastKnownPositionAsync).mockResolvedValue(null);
    const { result, unmount } = renderHook(() => useSunPlace(true));
    await settled();
    expect(result.current.longitude).toBeCloseTo(-79.8, 0);
    unmount();
    vi.mocked(Location.getForegroundPermissionsAsync).mockRejectedValue(new Error("off"));
    const again = renderHook(() => useSunPlace(true));
    await settled();
    expect(again.result.current.longitude).toBeCloseTo(-79.8, 0);
  });
});
