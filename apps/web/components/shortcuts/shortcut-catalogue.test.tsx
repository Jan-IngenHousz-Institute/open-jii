import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { CommandPalette } from "@/components/command/command-palette";
import { act, fireEvent, render, screen, within } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { SidebarProvider } from "@repo/ui/components/sidebar";

import { isKeyedShortcut, MOD_KEY, shortcutsFor } from "./shortcut-catalogue";
import type { KeyedShortcut } from "./shortcut-catalogue";
import { CHEATSHEET_OPEN_EVENT, COMMAND_PALETTE_OPEN_EVENT } from "./shortcut-events";
import { ShortcutHint } from "./shortcut-hint";
import { ShortcutsRoot } from "./shortcuts-root";

vi.mock("@/hooks/useGlobalSearch", () => ({
  useGlobalSearch: () => ({ results: [], isSearching: false, isError: false, enabled: false }),
}));

const FLAG_STATES = [true, false];

function renderSurfaces(calibrations: boolean) {
  return render(
    <SidebarProvider>
      <CalibrationFlagProvider isEnabled={calibrations}>
        <ShortcutsRoot locale="en-US" />
        <CommandPalette locale="en-US" />
      </CalibrationFlagProvider>
    </SidebarProvider>,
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

function renderRootWithList(calibrations: boolean) {
  return render(
    <SidebarProvider>
      <CalibrationFlagProvider isEnabled={calibrations}>
        <div data-shortcut-list="">
          <input data-inline-search="" aria-label="Search" />
          <button data-shortcut-filter="">Filter</button>
          <button data-shortcut-clear="">Clear</button>
          <button data-shortcut-previous="">Previous</button>
          <button data-shortcut-next="">Next</button>
        </div>
        <ShortcutHint />
        <ShortcutsRoot locale="en-US" />
      </CalibrationFlagProvider>
    </SidebarProvider>,
  );
}

describe("the shortcut catalogue", () => {
  it.each(FLAG_STATES)("binds every key the root owns (calibrations %s)", (calibrations) => {
    renderRootWithList(calibrations);
    const sheetOpened = vi.fn();
    window.addEventListener(CHEATSHEET_OPEN_EVENT, sheetOpened);
    const owned = shortcutsFor({ locale: "en-US", flags: { calibrations } })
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

  it.each(FLAG_STATES)("runs every go-to key it lists (calibrations %s)", (calibrations) => {
    const { router } = renderSurfaces(calibrations);
    const goTo = shortcutsFor({ locale: "en-US", flags: { calibrations } })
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

  it.each(FLAG_STATES)(
    "lists every key in the sheet by scope (calibrations %s)",
    (calibrations) => {
      renderSurfaces(calibrations);
      act(() => {
        window.dispatchEvent(new Event(CHEATSHEET_OPEN_EVENT));
      });
      const sheet = screen.getByRole("dialog");
      const keyed = shortcutsFor({ locale: "en-US", flags: { calibrations } }).filter(
        isKeyedShortcut,
      );

      const rows = within(sheet).getAllByRole("listitem");
      expect(rows).toHaveLength(keyed.length);
      keyed.forEach(({ labelKey }, index) => {
        expect(rows[index]).toHaveTextContent(labelKey);
      });
      expect(within(sheet).queryByText("shortcuts.calibrations") !== null).toBe(calibrations);
    },
  );

  it.each(FLAG_STATES)(
    "puts every palette command in the palette with its key (calibrations %s)",
    (calibrations) => {
      renderSurfaces(calibrations);
      act(() => {
        window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
      });
      const commands = shortcutsFor({ locale: "en-US", flags: { calibrations } }).filter(
        (shortcut) => shortcut.palette,
      );

      for (const command of commands) {
        const item = screen.getByText(command.palette?.labelKey ?? "").closest("[cmdk-item]");
        expect(item).not.toBeNull();
        if (isKeyedShortcut(command)) expect(item).toHaveTextContent(command.keys.join(" "));
      }
      expect(screen.queryByText("commandPalette.entries.calibrations") !== null).toBe(calibrations);
    },
  );
});
