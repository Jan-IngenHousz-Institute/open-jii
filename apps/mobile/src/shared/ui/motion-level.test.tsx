import { act, renderHook } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isSlowPhone, useMotionLevel } from "~/shared/ui/hooks/use-motion-level";

afterEach(() => vi.restoreAllMocks());

async function renderLevel(reduced: boolean) {
  vi.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(reduced);
  const view = renderHook(() => useMotionLevel());
  await act(async () => {
    await Promise.resolve();
  });
  return view.result;
}

describe("useMotionLevel", () => {
  it("moves in full, and not at all with reduced motion", async () => {
    expect((await renderLevel(false)).current).toBe("full");
    expect((await renderLevel(true)).current).toBe("none");
  });

  it("treats 4 GB and unknown memory as slow", () => {
    const GIB = 1024 ** 3;
    expect(isSlowPhone(3.7 * GIB)).toBe(true);
    expect(isSlowPhone(null)).toBe(true);
    expect(isSlowPhone(5.6 * GIB)).toBe(false);
  });
});
