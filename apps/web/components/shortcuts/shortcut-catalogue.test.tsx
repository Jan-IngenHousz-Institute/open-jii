import { AssistantProvider } from "@/components/assistant/assistant-context";
import { forgetAssistantPanel } from "@/components/assistant/assistant-storage";
import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { CommandPalette } from "@/components/command/command-palette";
import { createSession, createUseSessionResult } from "@/test/factories";
import { act, fireEvent, render, screen, within } from "@/test/test-utils";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useSession } from "@repo/auth/client";
import { SidebarProvider } from "@repo/ui/components/sidebar";

import { isKeyedShortcut, MOD_KEY, shortcutsFor } from "./shortcut-catalogue";
import type { KeyedShortcut } from "./shortcut-catalogue";
import { CHEATSHEET_OPEN_EVENT, COMMAND_PALETTE_OPEN_EVENT } from "./shortcut-events";
import { ShortcutHint } from "./shortcut-hint";
import { ShortcutsRoot } from "./shortcuts-root";

const FLAG_STATES = [true, false];

/** Every flag at once, on or off. */
const flagsFor = (isOn: boolean) => ({ calibrations: isOn, assistant: isOn });

function Flags({ isOn, children }: { isOn: boolean; children: ReactNode }) {
  return (
    <SidebarProvider>
      <CalibrationFlagProvider isEnabled={isOn}>
        <AssistantProvider userId="user-1" isEnabled={isOn}>
          {children}
        </AssistantProvider>
      </CalibrationFlagProvider>
    </SidebarProvider>
  );
}

beforeEach(() => {
  vi.mocked(useSession).mockReturnValue(createUseSessionResult({ data: createSession() }));
});
afterEach(() => {
  forgetAssistantPanel();
  vi.mocked(useSession).mockReturnValue(createUseSessionResult());
});

function renderSurfaces(isOn: boolean) {
  return render(
    <Flags isOn={isOn}>
      <ShortcutsRoot locale="en-US" />
      <CommandPalette locale="en-US" />
    </Flags>,
  );
}

// Esc belongs to whichever dialog is open, and the data table binds its own arrows.
const BOUND_ELSEWHERE = new Set(["close", "tablePreviousPage", "tableNextPage"]);

function press({ keys }: KeyedShortcut) {
  if (keys[0] === MOD_KEY) {
    fireEvent.keyDown(document.body, { key: keys[1].toLowerCase(), ctrlKey: true });
    return;
  }
  for (const key of keys) {
    fireEvent.keyDown(document.body, { key: key.toLowerCase(), shiftKey: key === "?" });
  }
}

function renderRootWithList(isOn: boolean) {
  return render(
    <Flags isOn={isOn}>
      <div data-shortcut-list="">
        <input data-inline-search="" aria-label="Search" />
        <button data-shortcut-filter="">Filter</button>
        <button data-shortcut-clear="">Clear</button>
        <button data-shortcut-previous="">Previous</button>
        <button data-shortcut-next="">Next</button>
      </div>
      <ShortcutHint />
      <ShortcutsRoot locale="en-US" />
    </Flags>,
  );
}

describe("the shortcut catalogue", () => {
  it.each(FLAG_STATES)("binds every key the root owns (flags %s)", (isOn) => {
    renderRootWithList(isOn);
    const sheetOpened = vi.fn();
    window.addEventListener(CHEATSHEET_OPEN_EVENT, sheetOpened);
    const owned = shortcutsFor({ locale: "en-US", flags: flagsFor(isOn) })
      .filter(isKeyedShortcut)
      .filter((shortcut) => !BOUND_ELSEWHERE.has(shortcut.id));

    for (const shortcut of owned) {
      press(shortcut);

      if (shortcut.id === "openSheet") expect(sheetOpened).toHaveBeenCalledTimes(1);
      else expect(screen.getByText(shortcut.labelKey)).toBeInTheDocument();
      act(() => {
        (document.activeElement as HTMLElement | null)?.blur();
      });
    }
    window.removeEventListener(CHEATSHEET_OPEN_EVENT, sheetOpened);
  });

  it.each(FLAG_STATES)("runs every go-to key it lists (flags %s)", (isOn) => {
    const { router } = renderSurfaces(isOn);
    const goTo = shortcutsFor({ locale: "en-US", flags: flagsFor(isOn) })
      .filter(isKeyedShortcut)
      .filter((shortcut) => shortcut.scope === "goTo");

    for (const { keys, target } of goTo) {
      const listener = vi.fn();
      if (target?.kind === "event") window.addEventListener(target.event, listener);
      vi.mocked(router.push).mockClear();

      fireEvent.keyDown(document.body, { key: keys[0].toLowerCase() });
      fireEvent.keyDown(document.body, { key: keys[1].toLowerCase() });

      if (target?.kind === "path") expect(router.push).toHaveBeenCalledWith(target.path);
      if (target?.kind === "event") {
        expect(listener).toHaveBeenCalledTimes(1);
        window.removeEventListener(target.event, listener);
      }
    }
  });

  it.each(FLAG_STATES)("lists every key in the sheet by scope (flags %s)", (isOn) => {
    renderSurfaces(isOn);
    act(() => {
      window.dispatchEvent(new Event(CHEATSHEET_OPEN_EVENT));
    });
    const sheet = screen.getByRole("dialog");
    const keyed = shortcutsFor({ locale: "en-US", flags: flagsFor(isOn) }).filter(isKeyedShortcut);

    const rows = within(sheet).getAllByRole("listitem");
    expect(rows).toHaveLength(keyed.length);
    keyed.forEach(({ labelKey }, index) => {
      expect(rows[index]).toHaveTextContent(labelKey);
    });
    expect(within(sheet).queryByText("shortcuts.calibrations") !== null).toBe(isOn);
    expect(within(sheet).queryByText("shortcuts.assistant") !== null).toBe(isOn);
  });

  it.each(FLAG_STATES)(
    "puts every palette command in the palette with its key (flags %s)",
    (isOn) => {
      renderSurfaces(isOn);
      act(() => {
        window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
      });
      const commands = shortcutsFor({ locale: "en-US", flags: flagsFor(isOn) }).filter(
        (shortcut) => shortcut.palette,
      );

      for (const command of commands) {
        const item = screen.getByText(command.palette?.labelKey ?? "").closest("[cmdk-item]");
        expect(item).not.toBeNull();
        if (isKeyedShortcut(command)) expect(item).toHaveTextContent(command.keys.join(" "));
      }
      expect(screen.queryByText("commandPalette.entries.calibrations") !== null).toBe(isOn);
      expect(screen.queryByText("commandPalette.entries.assistant") !== null).toBe(isOn);
    },
  );

  it("leaves the assistant's key to the browser for people without the assistant", () => {
    const { unmount } = renderSurfaces(false);
    expect(fireEvent.keyDown(document.body, { key: "j", ctrlKey: true })).toBe(true);
    unmount();

    renderSurfaces(true);
    expect(fireEvent.keyDown(document.body, { key: "j", ctrlKey: true })).toBe(false);
  });
});
