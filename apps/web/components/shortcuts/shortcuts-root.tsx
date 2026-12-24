"use client";

import { useAssistant } from "@/components/assistant/assistant-context";
import { useDepartureRouter } from "@/components/navigation/list-departure/list-departure";
import { modifierLabel } from "@/lib/platform";
import { useHotkey, useHotkeys } from "@tanstack/react-hotkeys";
import type { Hotkey } from "@tanstack/react-hotkeys";
import { usePathname } from "next/navigation";
import * as React from "react";

import { useTranslation } from "@repo/i18n";
import { useSidebar } from "@repo/ui/components/sidebar";

import { shortcutCreateSection } from "./create-request";
import { trackGoPrefix } from "./go-prefix";
import { GoToSequence } from "./go-to-sequence";
import type { GoToShortcut } from "./go-to-shortcut";
import { blockedByFocus, focusInlineSearch } from "./keyboard-shortcut-target";
import { runListShortcut, trackListInteraction } from "./list-shortcuts";
import { isKeyedShortcut, MOD_KEY, shortcutById } from "./shortcut-catalogue";
import type { KeyedShortcut } from "./shortcut-catalogue";
import { CHEATSHEET_OPEN_EVENT, COMMAND_PALETTE_OPEN_EVENT } from "./shortcut-events";
import { useRequestCreate } from "./use-request-create";
import { showShortcutHint } from "./use-shortcut-hint";
import { useShortcuts } from "./use-shortcuts";

const GUARD_OPTS = { preventDefault: false, stopPropagation: false } as const;

export function ShortcutsRoot({ locale }: { locale: string }) {
  const router = useDepartureRouter();
  const pathname = usePathname();
  const requestCreate = useRequestCreate(locale);
  const { toggleSidebar } = useSidebar();
  const assistant = useAssistant();
  const { t } = useTranslation("navigation");

  const shortcuts = useShortcuts(locale);
  const commandPalette = shortcutById(shortcuts, "commandPalette");
  const toggleSidebarKey = shortcutById(shortcuts, "toggleSidebar");
  const openSheet = shortcutById(shortcuts, "openSheet");
  const create = shortcutById(shortcuts, "create");
  const focusSearch = shortcutById(shortcuts, "focusSearch");
  const focusFilters = shortcutById(shortcuts, "focusFilters");
  const clearFilters = shortcutById(shortcuts, "clearFilters");
  const previousPage = shortcutById(shortcuts, "previousPage");
  const nextPage = shortcutById(shortcuts, "nextPage");
  const assistantKey = assistant && shortcutById(shortcuts, "assistant");

  const goToShortcuts = React.useMemo<GoToShortcut[]>(
    () =>
      shortcuts
        .filter(isKeyedShortcut)
        .flatMap(({ scope, keys, labelKey, target }) =>
          scope === "goTo" && target
            ? [{ key: keys[1] as Hotkey, label: t(labelKey), target }]
            : [],
        ),
    [shortcuts, t],
  );

  const navigate = React.useCallback(
    ({ key, label, target }: GoToShortcut) => {
      if (target.kind === "path") router.push(target.path);
      else if (target.kind === "event") window.dispatchEvent(new Event(target.event));
      showShortcutHint({ keys: ["G", String(key)], label });
    },
    [router],
  );

  const hint = React.useCallback(
    ({ keys, labelKey }: KeyedShortcut) =>
      showShortcutHint({
        keys: keys.map((key) => (key === MOD_KEY ? modifierLabel() : key)),
        label: t(labelKey),
      }),
    [t],
  );

  React.useEffect(() => {
    document.addEventListener("pointerdown", trackListInteraction, true);
    document.addEventListener("focusin", trackListInteraction, true);
    document.addEventListener("keydown", trackGoPrefix, true);
    return () => {
      document.removeEventListener("keydown", trackGoPrefix, true);
      document.removeEventListener("pointerdown", trackListInteraction, true);
      document.removeEventListener("focusin", trackListInteraction, true);
    };
  }, []);

  React.useEffect(() => {
    const onPunctuation = (event: KeyboardEvent) => {
      if (blockedByFocus(event)) return;
      if (!event.getModifierState("AltGraph")) {
        if (event.ctrlKey || event.metaKey) return;
        // macOS layouts such as German type [ and ] with Option.
        if (event.altKey && event.key !== previousPage.keys[0] && event.key !== nextPage.keys[0])
          return;
      }
      if (event.key === openSheet.keys[0]) {
        event.preventDefault();
        window.dispatchEvent(new Event(CHEATSHEET_OPEN_EVENT));
      } else if (event.key === focusSearch.keys[0]) {
        if (!focusInlineSearch()) return;
        event.preventDefault();
        hint(focusSearch);
      } else if (event.key === previousPage.keys[0] || event.key === nextPage.keys[0]) {
        const page = event.key === previousPage.keys[0] ? previousPage : nextPage;
        if (!runListShortcut(page === previousPage ? "[" : "]")) return;
        event.preventDefault();
        hint(page);
      }
    };
    document.addEventListener("keydown", onPunctuation);
    return () => document.removeEventListener("keydown", onPunctuation);
  }, [openSheet, focusSearch, previousPage, nextPage, hint]);

  useHotkey(
    commandPalette.keys.join("+") as Hotkey,
    () => {
      if (document.body.hasAttribute("data-shortcuts-blocked")) return;
      window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
      hint(commandPalette);
    },
    { preventDefault: true },
  );

  useHotkey(
    toggleSidebarKey.keys.join("+") as Hotkey,
    () => {
      if (document.body.hasAttribute("data-shortcuts-blocked")) return;
      toggleSidebar();
      hint(toggleSidebarKey);
    },
    { preventDefault: true },
  );

  // Left to the browser for people without the assistant.
  useHotkeys(
    assistantKey
      ? [
          {
            hotkey: assistantKey.keys.join("+") as Hotkey,
            callback: () => {
              if (document.body.hasAttribute("data-shortcuts-blocked")) return;
              if (assistant.isOpen) assistant.close();
              else assistant.open();
              hint(assistantKey);
            },
          },
        ]
      : [],
    { preventDefault: true },
  );

  useHotkey(
    "G",
    (event) => {
      if (blockedByFocus(event)) return;
      showShortcutHint({ keys: ["G", "…"], label: t("shortcuts.goTo"), prefix: true });
    },
    GUARD_OPTS,
  );

  useHotkey(
    create.keys[0] as Hotkey,
    (event) => {
      if (blockedByFocus(event) || pathname.endsWith("/new")) return;
      const section = shortcutCreateSection(pathname);
      if (!section) return;
      event.preventDefault();
      requestCreate(section);
      hint(create);
    },
    GUARD_OPTS,
  );

  useHotkey(
    focusFilters.keys[0] as Hotkey,
    (event) => {
      if (blockedByFocus(event) || !runListShortcut("f")) return;
      event.preventDefault();
      hint(focusFilters);
    },
    GUARD_OPTS,
  );

  useHotkey(
    clearFilters.keys[0] as Hotkey,
    (event) => {
      if (blockedByFocus(event) || !runListShortcut("x")) return;
      event.preventDefault();
      hint(clearFilters);
    },
    GUARD_OPTS,
  );

  return (
    <>
      {goToShortcuts.map((shortcut) => (
        <GoToSequence key={String(shortcut.key)} shortcut={shortcut} onNavigate={navigate} />
      ))}
    </>
  );
}
