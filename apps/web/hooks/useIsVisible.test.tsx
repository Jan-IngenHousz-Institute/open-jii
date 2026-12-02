import { act, renderHook } from "@/test/test-utils";
import { focusManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";

import { useIsVisible } from "./useIsVisible";

describe("useIsVisible", () => {
  afterEach(() => {
    focusManager.setFocused(undefined);
  });

  it("follows the tab's visibility as the query client tracks it", () => {
    const { result } = renderHook(() => useIsVisible());
    expect(result.current).toBe(true);

    act(() => focusManager.setFocused(false));
    expect(result.current).toBe(false);

    act(() => focusManager.setFocused(true));
    expect(result.current).toBe(true);
  });
});
