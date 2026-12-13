import { act, renderHook } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

import { useIsMobile } from "@repo/ui/hooks/use-mobile";

afterEach(() => {
  vi.restoreAllMocks();
});

it("uses the desktop server snapshot and follows the mobile media query until unmount", () => {
  const media = Object.assign(new EventTarget(), { matches: true });
  const remove = vi.spyOn(media, "removeEventListener");
  vi.spyOn(window, "matchMedia").mockReturnValue(media as MediaQueryList);

  function Width() {
    return useIsMobile() ? "mobile" : "desktop";
  }
  expect(renderToString(<Width />)).toBe("desktop");
  const { result, unmount } = renderHook(useIsMobile);
  expect(window.matchMedia).toHaveBeenCalledWith("(max-width: 767px)");
  expect(result.current).toBe(true);
  act(() => {
    media.matches = false;
    media.dispatchEvent(new Event("change"));
  });
  expect(result.current).toBe(false);
  unmount();
  expect(remove).toHaveBeenCalledWith("change", expect.any(Function));
});
