import { isEditableTarget } from "./is-editable-target";
import { activeShortcutList, visible } from "./list-shortcuts";

export function blockedByFocus(event: KeyboardEvent): boolean {
  return (
    event.isComposing || isEditableTarget(document.activeElement) || isEditableTarget(event.target)
  );
}

export function focusInlineSearch(): boolean {
  const listInput = activeShortcutList()?.querySelector<HTMLInputElement>("[data-inline-search]");
  const input =
    listInput && visible(listInput)
      ? listInput
      : Array.from(document.querySelectorAll<HTMLInputElement>("[data-inline-search]")).find(
          visible,
        );
  if (!input || input.disabled) return false;
  input.focus();
  return true;
}
