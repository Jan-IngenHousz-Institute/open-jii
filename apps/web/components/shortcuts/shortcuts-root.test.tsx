import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { CheatsheetDialog } from "@/components/command/cheatsheet-dialog";
import { NOTIFICATION_BELL_OPEN_EVENT } from "@/components/notifications/notifications-popover";
import { WHATS_NEW_OPEN_EVENT } from "@/components/whats-new/whats-new-shared";
import { BlockActions, BlockLayout } from "@/components/workbook/block-layout";
import { render, renderHook, fireEvent, screen, waitFor } from "@/test/test-utils";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog";
import { Dialog, DialogContent, DialogTitle } from "@repo/ui/components/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@repo/ui/components/popover";
import { SidebarProvider } from "@repo/ui/components/sidebar";

import { useCreateRequest } from "./create-request";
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
  it("keeps app shortcuts out of fullscreen workbooks even if the body gains focus", () => {
    const handler = vi.fn();
    const { router } = renderShortcuts(
      <>
        <ShortcutHint />
        <BlockLayout id="cell" outputOnly={false} source={<BlockActions />} />
      </>,
    );
    window.addEventListener(COMMAND_PALETTE_OPEN_EVENT, handler);
    try {
      fireEvent.click(screen.getByRole("button", { name: "layout.fullscreen" }));
      screen.getByRole("button", { name: "layout.exit" }).blur();
      key("k", { ctrlKey: true });
      key("b", { ctrlKey: true });
      key("g");
      key("e");
      expect(handler).not.toHaveBeenCalled();
      expect(screen.queryByText("shortcuts.toggleSidebar")).not.toBeInTheDocument();
      expect(router.push).not.toHaveBeenCalled();
      key("Escape");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      key("k", { ctrlKey: true });
      expect(handler).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener(COMMAND_PALETTE_OPEN_EVENT, handler);
    }
  });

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
    ["/en-US/platform/workbooks/wb-1", "workbooks"],
    ["/en-US/platform/devices/device-1", "devices"],
  ] as const)("C opens the section dialog on %s", (path, section) => {
    vi.mocked(usePathname).mockReturnValue(path);
    const handler = vi.fn();
    renderHook(() => useCreateRequest(section, handler));
    const { router } = renderShortcuts();
    key("c");
    expect(handler).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  // Creating a calibration posts straight away, so a stray key must not start one.
  it.each(["/en-US/platform/calibrations", "/en-US/platform/calibrations/cal-1"])(
    "C does nothing on %s",
    (path) => {
      vi.mocked(usePathname).mockReturnValue(path);
      const handler = vi.fn();
      renderHook(() => useCreateRequest("calibrations", handler));
      const { router } = renderShortcuts(undefined, "en-US", true);
      key("c");
      expect(handler).not.toHaveBeenCalled();
      expect(router.push).not.toHaveBeenCalled();
      expect(sessionStorage.length).toBe(0);
    },
  );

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

  // German macOS layouts type [ and ] as Option+5 and Option+6.
  it("pages with [ and ] typed through Option", () => {
    const previous = vi.fn();
    const next = vi.fn();
    renderShortcuts(
      <div data-shortcut-list="">
        <button data-shortcut-previous="" onClick={previous}>
          Previous
        </button>
        <button data-shortcut-next="" onClick={next}>
          Next
        </button>
      </div>,
    );
    key("[", { altKey: true });
    key("]", { altKey: true });
    expect(previous).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
  });

  // Windows AltGr layouts report Ctrl+Alt with AltGraph set.
  it("accepts / and [ typed through AltGr", () => {
    const previous = vi.fn();
    renderShortcuts(
      <div data-shortcut-list="">
        <input data-inline-search="" />
        <button data-shortcut-previous="" onClick={previous}>
          Previous
        </button>
      </div>,
    );
    const altGr = { ctrlKey: true, altKey: true, modifierAltGraph: true } as KeyboardEventInit;
    key("[", altGr);
    expect(previous).toHaveBeenCalledTimes(1);
    key("/", altGr);
    expect(document.activeElement).toBe(document.querySelector("[data-inline-search]"));
  });

  it("ignores / and ? typed with Option", () => {
    const sheet = vi.fn();
    window.addEventListener(CHEATSHEET_OPEN_EVENT, sheet);
    renderShortcuts(<input data-inline-search="" />);
    key("/", { altKey: true });
    key("?", { altKey: true, shiftKey: true });
    expect(document.activeElement).toBe(document.body);
    expect(sheet).not.toHaveBeenCalled();
    window.removeEventListener(CHEATSHEET_OPEN_EVENT, sheet);
  });

  it("leaves [ and ] alone with Ctrl or ⌘ held", () => {
    const next = vi.fn();
    renderShortcuts(
      <div data-shortcut-list="">
        <button data-shortcut-next="" onClick={next}>
          Next
        </button>
      </div>,
    );
    key("]", { ctrlKey: true });
    key("]", { metaKey: true, altKey: true });
    expect(next).not.toHaveBeenCalled();
  });

  it("ignores keys that belong to an IME composition", () => {
    const next = vi.fn();
    const { router } = renderShortcuts(
      <div data-shortcut-list="">
        <button data-shortcut-next="" onClick={next}>
          Next
        </button>
      </div>,
    );
    key("]", { isComposing: true });
    key("c", { isComposing: true });
    expect(next).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("does not fire single-key shortcuts while typing in an input", () => {
    const { router } = renderShortcuts(<input data-testid="field" />);
    const field = screen.getByTestId("field");
    fireEvent.keyDown(field, { key: "g" });
    fireEvent.keyDown(field, { key: "e" });
    expect(router.push).not.toHaveBeenCalled();
  });

  it("keeps the cheatsheet open on G and closes it once G E navigates", async () => {
    const { router } = renderShortcuts(<CheatsheetDialog />);
    key("?", { shiftKey: true });
    const close = screen.getByRole("button", { name: "Close" });
    close.focus();

    fireEvent.keyDown(close, { key: "g" });
    expect(screen.getByText("shortcuts.title")).toBeInTheDocument();

    fireEvent.keyDown(close, { key: "e" });
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/experiments");
    await waitFor(() => expect(screen.queryByText("shortcuts.title")).not.toBeInTheDocument());
  });

  it("ignores C and G D pressed inside an open dialog", () => {
    const { router } = renderShortcuts(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Edit</DialogTitle>
          <button>Inside</button>
        </DialogContent>
      </Dialog>,
    );
    const inside = screen.getByRole("button", { name: "Inside" });
    inside.focus();
    fireEvent.keyDown(inside, { key: "c" });
    fireEvent.keyDown(inside, { key: "g" });
    fireEvent.keyDown(inside, { key: "d" });
    expect(router.push).not.toHaveBeenCalled();
  });

  it("ignores keys pressed inside an open alert dialog", () => {
    const { router } = renderShortcuts(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogTitle>Delete?</AlertDialogTitle>
          <AlertDialogCancel>Keep</AlertDialogCancel>
        </AlertDialogContent>
      </AlertDialog>,
    );
    const inside = screen.getByRole("button", { name: "Keep" });
    inside.focus();
    fireEvent.keyDown(inside, { key: "c" });
    expect(router.push).not.toHaveBeenCalled();
  });

  it("ignores X pressed inside an open popover", () => {
    const clear = vi.fn();
    renderShortcuts(
      <div data-shortcut-list="">
        <button data-shortcut-clear="" onClick={clear}>
          Clear
        </button>
        <Popover open>
          <PopoverTrigger>Filters</PopoverTrigger>
          <PopoverContent>
            <button>Inside</button>
          </PopoverContent>
        </Popover>
      </div>,
    );
    const inside = screen.getByRole("button", { name: "Inside" });
    inside.focus();
    fireEvent.keyDown(inside, { key: "x" });
    expect(clear).not.toHaveBeenCalled();
  });

  it("still runs keys while focus is in the shortcut cheatsheet", () => {
    const { router } = renderShortcuts(<CheatsheetDialog />);
    key("?", { shiftKey: true });
    const close = screen.getByRole("button", { name: "Close" });
    close.focus();
    fireEvent.keyDown(close, { key: "c" });
    expect(router.push).toHaveBeenCalledWith("/en-US/platform/experiments/new");
  });

  it("shows a 'Go to…' hint when entering g-mode", () => {
    renderShortcuts(<ShortcutHint />);
    key("g");
    expect(screen.getByText("shortcuts.goTo")).toBeInTheDocument();
  });
});
