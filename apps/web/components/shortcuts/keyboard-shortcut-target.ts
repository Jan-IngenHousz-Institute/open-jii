import { flushSync } from "react-dom";

import { isEditableTarget } from "./is-editable-target";
import { activeShortcutList, visibleShortcutControl } from "./list-shortcuts";

const OPEN_FILTER_PICKER = "[data-filter-picker][data-state='open']";

export function blockedByFocus(event: KeyboardEvent): boolean {
  return isEditableTarget(document.activeElement) || isEditableTarget(event.target);
}

// The filter pickers are cmdk lists with nothing to type into, so X stays a shortcut there.
export function focusInFilterPicker(): boolean {
  return document.activeElement instanceof Element
    ? document.activeElement.closest(OPEN_FILTER_PICKER) !== null
    : false;
}

// Escape closes one popover layer at a time, and a value list sits on top of its filter menu.
export function closeFilterPickers(): void {
  for (let layer = 0; layer < 3 && document.querySelector(OPEN_FILTER_PICKER); layer++) {
    flushSync(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
  }
}

export function focusInlineSearch(): boolean {
  const listInput = activeShortcutList()?.querySelector<HTMLInputElement>("[data-inline-search]");
  const input =
    listInput && visibleShortcutControl(listInput)
      ? listInput
      : Array.from(document.querySelectorAll<HTMLInputElement>("[data-inline-search]")).find(
          visibleShortcutControl,
        );
  if (!input || input.disabled) return false;
  input.focus();
  return true;
}
