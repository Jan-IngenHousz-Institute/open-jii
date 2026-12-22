import { renderHook } from "@testing-library/react";
import { useFonts } from "expo-font";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useAppFonts } from "./use-app-fonts";

const logError = vi.hoisted(() => vi.fn());

vi.mock("expo-font", () => ({ useFonts: vi.fn() }));
vi.mock("@expo/vector-icons/FontAwesome", () => ({ default: { font: {} } }));
vi.mock("~/shared/theme/fonts", () => ({ fontFiles: {} }));
vi.mock("~/shared/observability/logger", () => ({ createLogger: () => ({ error: logError }) }));

describe("useAppFonts", () => {
  beforeEach(() => {
    logError.mockClear();
  });

  it("waits while the fonts load", () => {
    vi.mocked(useFonts).mockReturnValue([false, null]);

    expect(renderHook(() => useAppFonts()).result.current).toBe(false);
  });

  it("is ready when the fonts are loaded", () => {
    vi.mocked(useFonts).mockReturnValue([true, null]);

    expect(renderHook(() => useAppFonts()).result.current).toBe(true);
    expect(logError).not.toHaveBeenCalled();
  });

  it("is ready when a font fails, so the app starts with the system font", () => {
    vi.mocked(useFonts).mockReturnValue([false, new Error("bad font")]);

    expect(renderHook(() => useAppFonts()).result.current).toBe(true);
    expect(logError).toHaveBeenCalledWith("font load error", { err: "bad font" });
  });
});
