import { blockedByFocus } from "./keyboard-shortcut-target";

let prefixBlocked = false;

export function trackGoPrefix(event: KeyboardEvent): void {
  if (event.key.toLowerCase() !== "g" || event.ctrlKey || event.metaKey || event.altKey) return;
  prefixBlocked = blockedByFocus(event);
}

export function goPrefixBlocked(): boolean {
  return prefixBlocked;
}
