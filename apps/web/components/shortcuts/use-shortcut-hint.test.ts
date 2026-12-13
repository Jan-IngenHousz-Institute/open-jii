import { act, renderHook } from "@/test/test-utils";
import { afterEach, expect, it, vi } from "vitest";

import { showShortcutHint, useShortcutHint } from "./use-shortcut-hint.ts";

afterEach(() => {
  vi.useRealTimers();
});

it("shows the current hint to late subscribers and clears both after expiry", () => {
  vi.useFakeTimers();
  const first = renderHook(useShortcutHint);
  act(() => showShortcutHint({ keys: ["G"], label: "Go", prefix: true }));
  const second = renderHook(useShortcutHint);
  expect(first.result.current?.label).toBe("Go");
  expect(second.result.current).toBe(first.result.current);
  act(() => {
    vi.advanceTimersByTime(1200);
  });
  expect(first.result.current).toBeNull();
  expect(second.result.current).toBeNull();
});
