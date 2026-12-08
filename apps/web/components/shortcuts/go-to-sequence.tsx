"use client";

import { useHotkeySequence } from "@tanstack/react-hotkeys";

import type { GoToShortcut } from "./go-to-shortcut";
import { blockedByFocus } from "./keyboard-shortcut-target";

const G_MODE_TIMEOUT_MS = 1500;
const GUARD_OPTS = { preventDefault: false, stopPropagation: false } as const;

export function GoToSequence({
  shortcut,
  onNavigate,
}: {
  shortcut: GoToShortcut;
  onNavigate: (shortcut: GoToShortcut) => void;
}) {
  useHotkeySequence(
    ["G", shortcut.key],
    (event) => {
      if (blockedByFocus(event)) return;
      event.preventDefault();
      onNavigate(shortcut);
    },
    { ...GUARD_OPTS, timeout: G_MODE_TIMEOUT_MS },
  );
  return null;
}
