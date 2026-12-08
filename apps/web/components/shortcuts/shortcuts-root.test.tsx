import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import {
  OPEN_DEVICE_REGISTER_EVENT,
  OPEN_WORKBOOK_CREATE_EVENT,
} from "@/components/navigation/site-header/platform-header-events";
import { NOTIFICATION_BELL_OPEN_EVENT } from "@/components/notifications/notifications-popover";
import { WHATS_NEW_OPEN_EVENT } from "@/components/whats-new/whats-new-shared";
import { render, fireEvent, screen } from "@/test/test-utils";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { SidebarProvider } from "@repo/ui/components/sidebar";

import { CHEATSHEET_OPEN_EVENT, COMMAND_PALETTE_OPEN_EVENT } from "./shortcut-events";
import { ShortcutHint } from "./shortcut-hint";
import { ShortcutsRoot } from "./shortcuts-root";

// ShortcutsRoot reads useSidebar(), so it must render inside a SidebarProvider.
function renderShortcuts(extra?: ReactNode, locale = "en-US", isCalibrationEnabled = false) {
  return render(
    <SidebarProvider>
      <CalibrationFlagProvider isEnabled={isCalibrationEnabled}>
        {extra}
        <ShortcutsRoot locale={locale} />
      </CalibrationFlagProvider>
    </SidebarProvider>,
  );
}

function key(k: string, init: KeyboardEventInit = {}) {
  fireEvent.keyDown(document.body, { key: k, ...init });
}

beforeEach(() => vi.clearAllMocks());

describe("ShortcutsRoot", () => {
  it("opens the command palette on Ctrl/⌘+K", () => {
    const handler = vi.fn();
    window.addEventListener(COMMAND_PALETTE_OPEN_EVENT, handler);
    renderShortcuts();
    key("k", { ctrlKey: true });
    expect(handler).toHaveBeenCalledTimes(1);
    window.removeEventListener(COMMAND_PALETTE_OPEN_EVENT, handler);
  });

  it("toggles the sidebar on Ctrl/⌘+B and says so", () => {
    renderShortcuts(<ShortcutHint />);
    key("b", { ctrlKey: true });
    expect(screen.getByText("shortcuts.toggleSidebar")).toBeInTheDocument();
  });

  it("opens the cheatsheet on ? (Shift+/)", () => {
    const handler = vi.fn();
    window.addEventListener(CHEATSHEET_OPEN_EVENT, handler);
    renderShortcuts();
    key("?", { shiftKey: true });
    expect(handler).toHaveBeenCalledTimes(1);
    window.removeEventListener(CHEATSHEET_OPEN_EVENT, handler);
  });

  it("navigates via g-then-letter (G E -> experiments)", () => {
    const { router } = renderShortcuts();
    key("g");
    key("e");
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/experiments");
  });

  it("navigates via g-then-o to organizations", () => {
    const { router } = renderShortcuts();
    key("g");
    key("o");
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/organizations");
  });

  it.each([
    ["s", "/en-US/platform/account/security"],
    ["a", "/en-US/platform/account"],
    ["d", "/en-US/platform/devices"],
    ["v", "/en-US/platform/experiments-archive"],
  ])("G %s opens %s", (letter, path) => {
    const { router } = renderShortcuts();
    key("g");
    key(letter);
    expect(router.push).toHaveBeenCalledWith(path);
  });

  it("G L opens Calibrations when enabled", () => {
    const { router } = renderShortcuts(undefined, "en-US", true);
    key("g");
    key("l");
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/calibrations");
  });

  it("g-then-n opens the notification bell instead of navigating", () => {
    const handler = vi.fn();
    window.addEventListener(NOTIFICATION_BELL_OPEN_EVENT, handler);
    const { router } = renderShortcuts();
    key("g");
    key("n");
    expect(handler).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    window.removeEventListener(NOTIFICATION_BELL_OPEN_EVENT, handler);
  });

  it("g-then-r opens the What's new panel instead of navigating", () => {
    const handler = vi.fn();
    window.addEventListener(WHATS_NEW_OPEN_EVENT, handler);
    const { router } = renderShortcuts();
    key("g");
    key("r");
    expect(handler).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    window.removeEventListener(WHATS_NEW_OPEN_EVENT, handler);
  });

  it("C creates route-aware (on /platform/experiments -> new)", () => {
    const { router } = renderShortcuts();
    key("c");
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/experiments/new");
  });

  it("C uses the organization create route from a detail page", () => {
    vi.mocked(usePathname).mockReturnValue("/en-US/platform/organizations/org-1/members");
    const { router } = renderShortcuts();
    key("c");
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/organizations/new");
  });

  it.each([
    ["/en-US/platform/workbooks/wb-1", OPEN_WORKBOOK_CREATE_EVENT],
    ["/en-US/platform/devices/device-1", OPEN_DEVICE_REGISTER_EVENT],
  ])("C opens the section dialog on %s", (path, eventName) => {
    vi.mocked(usePathname).mockReturnValue(path);
    const handler = vi.fn();
    window.addEventListener(eventName, handler);
    const { router } = renderShortcuts();
    key("c");
    expect(handler).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    window.removeEventListener(eventName, handler);
  });

  it("C returns to the calibration list to start creation from a detail page", () => {
    vi.mocked(usePathname).mockReturnValue("/en-US/platform/calibrations/cal-1");
    const { router } = renderShortcuts(undefined, "en-US", true);
    key("c");
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/calibrations");
    sessionStorage.clear();
  });

  it("C does nothing in the read-only archive", () => {
    vi.mocked(usePathname).mockReturnValue("/en-US/platform/experiments-archive");
    const { router } = renderShortcuts();
    key("c");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("/ focuses the page's inline search input", () => {
    renderShortcuts(<input data-inline-search="" data-testid="search" />);
    key("/");
    expect(document.activeElement).toBe(document.querySelector("[data-inline-search]"));
  });

  it.each(["en-US", "nl-NL", "de-DE"])("/ focuses marked search in %s", (locale) => {
    renderShortcuts(<input data-inline-search="" placeholder="Suchen" />, locale);
    key("/", { shiftKey: true });
    expect(document.activeElement).toBe(document.querySelector("[data-inline-search]"));
  });

  it("list keys target the last list used and respect unavailable directions", () => {
    const first = vi.fn();
    const second = vi.fn();
    renderShortcuts(
      <>
        <div data-shortcut-list="" data-testid="first-list">
          <button data-shortcut-filter="">First filter</button>
          <button data-shortcut-clear="" onClick={first}>
            First clear
          </button>
          <button data-shortcut-next="" onClick={first}>
            First next
          </button>
        </div>
        <div data-shortcut-list="" data-testid="second-list">
          <button data-shortcut-filter="">Second filter</button>
          <button data-shortcut-clear="" onClick={second}>
            Second clear
          </button>
          <button data-shortcut-next="" onClick={second}>
            Second next
          </button>
          <button data-shortcut-previous="" disabled>
            Second previous
          </button>
        </div>
      </>,
    );
    key("x");
    expect(first).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(screen.getByTestId("second-list"));
    key("f");
    expect(document.activeElement).toHaveTextContent("Second filter");
    key("]", { shiftKey: true });
    key("[");
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("does not fire single-key shortcuts while typing in an input", () => {
    const { router } = renderShortcuts(<input data-testid="field" />);
    const field = screen.getByTestId("field");
    fireEvent.keyDown(field, { key: "g" });
    fireEvent.keyDown(field, { key: "e" });
    expect(router.push).not.toHaveBeenCalled();
  });

  it("shows a 'Go to…' hint when entering g-mode", () => {
    renderShortcuts(<ShortcutHint />);
    key("g");
    expect(screen.getByText("shortcuts.goTo")).toBeInTheDocument();
  });
});
