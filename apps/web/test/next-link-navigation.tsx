import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import type { NextRouter } from "next/router";
import type { ReactElement } from "react";
import { vi } from "vitest";

import { fireEvent, render } from "./test-utils";

export function renderWithLinkRouter(ui: ReactElement) {
  const { pathname, search } = window.location;
  const push = vi.fn<NextRouter["push"]>().mockResolvedValue(true);
  const router: NextRouter = {
    pathname,
    route: pathname,
    asPath: pathname + search,
    basePath: "",
    query: {},
    isFallback: false,
    isLocaleDomain: false,
    isPreview: false,
    isReady: true,
    push,
    replace: vi.fn<NextRouter["replace"]>().mockResolvedValue(true),
    back: vi.fn(),
    forward: vi.fn(),
    reload: vi.fn(),
    prefetch: vi.fn<NextRouter["prefetch"]>().mockResolvedValue(undefined),
    beforePopState: vi.fn(),
    events: { on: vi.fn(), off: vi.fn(), emit: vi.fn() },
  };

  render(<RouterContext.Provider value={router}>{ui}</RouterContext.Provider>);
  return { push };
}

export function browserHandlesLinkClick(link: HTMLElement) {
  let browserNavigation = false;
  function observeClick(event: MouseEvent) {
    browserNavigation = !event.defaultPrevented;
    // jsdom cannot follow a document link.
    event.preventDefault();
  }
  document.addEventListener("click", observeClick, { once: true });
  try {
    fireEvent.click(link);
    return browserNavigation;
  } finally {
    document.removeEventListener("click", observeClick);
  }
}
