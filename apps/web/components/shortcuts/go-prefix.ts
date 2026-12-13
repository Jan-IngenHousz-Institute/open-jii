import { matchesKeyboardEvent } from "@tanstack/react-hotkeys";

import { blockedByFocus } from "./keyboard-shortcut-target";

let prefixBlocked = false;

export function trackGoPrefix(event: KeyboardEvent): void {
  if (!matchesKeyboardEvent(event, "G")) return;
  prefixBlocked = blockedByFocus(event);
}

export function goPrefixBlocked(): boolean {
  return prefixBlocked;
}
