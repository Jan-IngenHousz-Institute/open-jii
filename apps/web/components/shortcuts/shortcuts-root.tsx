"use client";

import { useIsCalibrationEnabled } from "@/components/calibrations/calibration-flag-context";
import { useDepartureRouter } from "@/components/navigation/list-departure/list-departure";
import { NOTIFICATION_BELL_OPEN_EVENT } from "@/components/notifications/notifications-popover";
import { WHATS_NEW_OPEN_EVENT } from "@/components/whats-new/whats-new-shared";
import { modifierLabel } from "@/lib/platform";
import { useHotkey } from "@tanstack/react-hotkeys";
import type { Hotkey } from "@tanstack/react-hotkeys";
import { usePathname } from "next/navigation";
import * as React from "react";

import { useTranslation } from "@repo/i18n";
import { useSidebar } from "@repo/ui/components/sidebar";

import { runCreateAction, sectionFromPath } from "./create-action";
import { GoToSequence } from "./go-to-sequence";
import type { GoToShortcut } from "./go-to-shortcut";
import {
  blockedByFocus,
  closeFilterPickers,
  focusInFilterPicker,
  focusInlineSearch,
} from "./keyboard-shortcut-target";
import { runListShortcut, trackListInteraction } from "./list-shortcuts";
import { showShortcutHint } from "./use-shortcut-hint";

const COMMAND_PALETTE_OPEN_EVENT = "openjii:open-command-palette";
const CHEATSHEET_OPEN_EVENT = "openjii:open-cheatsheet";
const GUARD_OPTS = { preventDefault: false, stopPropagation: false } as const;

export function ShortcutsRoot({ locale }: { locale: string }) {
  const router = useDepartureRouter();
  const pathname = usePathname();
  const { toggleSidebar } = useSidebar();
  const isCalibrationEnabled = useIsCalibrationEnabled();
  const { t } = useTranslation("navigation");

  const goToShortcuts = React.useMemo<GoToShortcut[]>(
    () => [
      { key: "H", label: t("shortcuts.home"), path: `/${locale}/platform` },
      { key: "E", label: t("shortcuts.experiments"), path: `/${locale}/platform/experiments` },
      { key: "V", label: t("shortcuts.archive"), path: `/${locale}/platform/experiments-archive` },
      { key: "D", label: t("shortcuts.devices"), path: `/${locale}/platform/devices` },
      ...(isCalibrationEnabled
        ? [
            {
              key: "L" as Hotkey,
              label: t("shortcuts.calibrations"),
              path: `/${locale}/platform/calibrations`,
            },
          ]
        : []),
      { key: "W", label: t("shortcuts.workbooks"), path: `/${locale}/platform/workbooks` },
      { key: "P", label: t("shortcuts.protocols"), path: `/${locale}/platform/protocols` },
      { key: "M", label: t("shortcuts.macros"), path: `/${locale}/platform/macros` },
      { key: "O", label: t("shortcuts.organizations"), path: `/${locale}/platform/organizations` },
      {
        key: "T",
        label: t("shortcuts.transferRequests"),
        path: `/${locale}/platform/transfer-request`,
      },
      { key: "S", label: t("shortcuts.security"), path: `/${locale}/platform/account/security` },
      { key: "A", label: t("shortcuts.account"), path: `/${locale}/platform/account` },
      {
        key: "N",
        label: t("shortcuts.notifications"),
        action: () => window.dispatchEvent(new Event(NOTIFICATION_BELL_OPEN_EVENT)),
      },
      {
        key: "R",
        label: t("shortcuts.whatsNew"),
        action: () => window.dispatchEvent(new Event(WHATS_NEW_OPEN_EVENT)),
      },
    ],
    [locale, isCalibrationEnabled, t],
  );

  const navigate = React.useCallback(
    (shortcut: GoToShortcut) => {
      if (shortcut.path) router.push(shortcut.path);
      else shortcut.action?.();
      showShortcutHint({ keys: ["G", String(shortcut.key)], label: shortcut.label });
    },
    [router],
  );

  React.useEffect(() => {
    document.addEventListener("pointerdown", trackListInteraction, true);
    document.addEventListener("focusin", trackListInteraction, true);
    return () => {
      document.removeEventListener("pointerdown", trackListInteraction, true);
      document.removeEventListener("focusin", trackListInteraction, true);
    };
  }, []);

  React.useEffect(() => {
    const onPunctuation = (event: KeyboardEvent) => {
      if (blockedByFocus(event)) return;
      if ((event.ctrlKey || event.altKey || event.metaKey) && !event.getModifierState("AltGraph"))
        return;
      if (event.key === "?") {
        event.preventDefault();
        window.dispatchEvent(new Event(CHEATSHEET_OPEN_EVENT));
      } else if (event.key === "/") {
        if (!focusInlineSearch()) return;
        event.preventDefault();
        showShortcutHint({ keys: ["/"], label: t("shortcuts.focusSearch") });
      } else if (event.key === "[" || event.key === "]") {
        if (!runListShortcut(event.key)) return;
        event.preventDefault();
        showShortcutHint({
          keys: [event.key],
          label: t(event.key === "[" ? "shortcuts.previousPage" : "shortcuts.nextPage"),
        });
      }
    };
    document.addEventListener("keydown", onPunctuation);
    return () => document.removeEventListener("keydown", onPunctuation);
  }, [t]);

  useHotkey(
    "Mod+K",
    () => {
      window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
      showShortcutHint({ keys: [modifierLabel(), "K"], label: t("shortcuts.commandPalette") });
    },
    { preventDefault: true },
  );

  useHotkey(
    "Mod+B",
    () => {
      toggleSidebar();
      showShortcutHint({ keys: [modifierLabel(), "B"], label: t("shortcuts.toggleSidebar") });
    },
    { preventDefault: true },
  );

  useHotkey(
    "G",
    (event) => {
      if (blockedByFocus(event)) return;
      showShortcutHint({ keys: ["G", "…"], label: t("shortcuts.goTo") });
    },
    GUARD_OPTS,
  );

  useHotkey(
    "C",
    (event) => {
      if (blockedByFocus(event) || pathname.endsWith("/new")) return;
      const section = sectionFromPath(pathname);
      if (
        section !== "experiments" &&
        section !== "protocols" &&
        section !== "macros" &&
        section !== "organizations" &&
        section !== "workbooks" &&
        section !== "devices" &&
        !(section === "calibrations" && isCalibrationEnabled)
      )
        return;
      event.preventDefault();
      runCreateAction(section, locale, pathname, (path) => router.push(path));
      showShortcutHint({ keys: ["C"], label: t("shortcuts.create") });
    },
    GUARD_OPTS,
  );

  useHotkey(
    "F",
    (event) => {
      if (blockedByFocus(event) || !runListShortcut("f")) return;
      event.preventDefault();
      showShortcutHint({ keys: ["F"], label: t("shortcuts.focusFilters") });
    },
    GUARD_OPTS,
  );

  useHotkey(
    "X",
    (event) => {
      const inPicker = focusInFilterPicker();
      if ((!inPicker && blockedByFocus(event)) || !runListShortcut("x")) return;
      event.preventDefault();
      if (inPicker) closeFilterPickers();
      showShortcutHint({ keys: ["X"], label: t("shortcuts.clearFilters") });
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

export { COMMAND_PALETTE_OPEN_EVENT, CHEATSHEET_OPEN_EVENT };
