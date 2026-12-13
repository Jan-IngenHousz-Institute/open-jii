import { act, render } from "@testing-library/react";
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
  const container = document.createElement("div");
  container.innerHTML = renderToString(<Width />);
  expect(container.textContent).toBe("desktop");
  const onRecoverableError = vi.fn();
  const { unmount } = render(<Width />, { container, hydrate: true, onRecoverableError });
  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(window.matchMedia).toHaveBeenCalledWith("(max-width: 767px)");
  expect(container.textContent).toBe("mobile");
  act(() => {
    media.matches = false;
    media.dispatchEvent(new Event("change"));
  });
  expect(container.textContent).toBe("desktop");
  unmount();
  expect(remove).toHaveBeenCalledWith("change", expect.any(Function));
});
