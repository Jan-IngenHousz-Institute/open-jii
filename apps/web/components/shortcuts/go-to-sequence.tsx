"use client";

import { useHotkey } from "@tanstack/react-hotkeys";

import { goPrefixBlocked } from "./go-prefix";
import type { GoToShortcut } from "./go-to-shortcut";
import { blockedByFocus } from "./keyboard-shortcut-target";

const G_MODE_TIMEOUT_MS = 1500;
const GUARD_OPTS = { ignoreInputs: false, preventDefault: false, stopPropagation: false } as const;

export function GoToSequence({
  shortcut,
  onNavigate,
}: {
  shortcut: GoToShortcut;
  onNavigate: (shortcut: GoToShortcut) => void;
}) {
  useHotkey(
    ["G", shortcut.key],
    (event) => {
      if (blockedByFocus(event) || goPrefixBlocked()) return;
      event.preventDefault();
      onNavigate(shortcut);
    },
    { ...GUARD_OPTS, timeout: G_MODE_TIMEOUT_MS },
  );
  return null;
}
