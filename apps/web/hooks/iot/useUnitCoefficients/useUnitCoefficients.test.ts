import { act, renderHook, waitFor } from "@/test/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IDeviceDriver, StoredCoefficients } from "@repo/iot";
import { MiniParDriver, readStoredCoefficients } from "@repo/iot";

import { useUnitCoefficients } from "./useUnitCoefficients";

vi.mock("@repo/iot", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  readStoredCoefficients: vi.fn(),
}));

const HELD: StoredCoefficients = { par: { slope: 0.96, intercept: -1.08 } };
const OTHER: StoredCoefficients = { par: { slope: 1.02, intercept: 0.4 } };

function deferred() {
  let resolve: (value: StoredCoefficients) => void = () => undefined;
  const promise = new Promise<StoredCoefficients>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

function renderUnit(unit: { driver: IDeviceDriver; family: string } | undefined) {
  return renderHook(({ current }) => useUnitCoefficients(current), {
    initialProps: { current: unit },
  });
}

describe("useUnitCoefficients", () => {
  beforeEach(() => {
    vi.mocked(readStoredCoefficients).mockReset();
  });

  it("asks nothing when no unit is connected", () => {
    const { result } = renderUnit(undefined);

    expect(result.current).toBeUndefined();
    expect(readStoredCoefficients).not.toHaveBeenCalled();
  });

  it("asks nothing of a family the device package has no driver for", () => {
    const { result } = renderUnit({ driver: new MiniParDriver(), family: "ambyte" });

    expect(result.current).toBeUndefined();
    expect(readStoredCoefficients).not.toHaveBeenCalled();
  });

  it("reads the unit once, as the family it identified as", async () => {
    const driver = new MiniParDriver();
    vi.mocked(readStoredCoefficients).mockResolvedValue(HELD);

    const { result, rerender } = renderUnit({ driver, family: "minipar" });
    await waitFor(() => expect(result.current).toEqual(HELD));
    rerender({ current: { driver, family: "minipar" } });

    expect(readStoredCoefficients).toHaveBeenCalledTimes(1);
    expect(readStoredCoefficients).toHaveBeenCalledWith(driver, "minipar");
  });

  it("holds nothing when the read fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(readStoredCoefficients).mockRejectedValue(new Error("port closed"));

    const { result } = renderUnit({ driver: new MiniParDriver(), family: "minipar" });

    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(result.current).toBeUndefined();
    error.mockRestore();
  });

  it("keeps the new unit's values when the unit before it answers late", async () => {
    const first = new MiniParDriver();
    const second = new MiniParDriver();
    const late = deferred();
    vi.mocked(readStoredCoefficients).mockReturnValueOnce(late.promise);
    vi.mocked(readStoredCoefficients).mockResolvedValueOnce(OTHER);

    const { result, rerender } = renderUnit({ driver: first, family: "minipar" });
    rerender({ current: { driver: second, family: "minipar" } });
    await waitFor(() => expect(result.current).toEqual(OTHER));
    await act(async () => {
      late.resolve(HELD);
      await late.promise;
    });

    expect(result.current).toEqual(OTHER);
  });

  it("shows nothing of the unit before while the new unit's read is pending", async () => {
    const first = new MiniParDriver();
    const second = new MiniParDriver();
    vi.mocked(readStoredCoefficients).mockResolvedValueOnce(HELD);
    vi.mocked(readStoredCoefficients).mockReturnValueOnce(new Promise(() => undefined));

    const { result, rerender } = renderUnit({ driver: first, family: "minipar" });
    await waitFor(() => expect(result.current).toEqual(HELD));
    rerender({ current: { driver: second, family: "minipar" } });

    expect(result.current).toBeUndefined();
  });
});
