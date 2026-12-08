let lastUsedList: HTMLElement | null = null;

function visible(element: HTMLElement): boolean {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.hidden || node.inert || node.getAttribute("aria-hidden") === "true") return false;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

export function trackListInteraction(event: Event): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const list = target.closest<HTMLElement>("[data-shortcut-list]");
  if (list && visible(list)) lastUsedList = list;
}

export function activeShortcutList(): HTMLElement | null {
  if (lastUsedList?.isConnected && visible(lastUsedList)) return lastUsedList;
  return (
    Array.from(document.querySelectorAll<HTMLElement>("[data-shortcut-list]")).find(visible) ?? null
  );
}

export function visibleShortcutControl(element: HTMLElement): boolean {
  return visible(element);
}

export function runListShortcut(key: "f" | "x" | "[" | "]"): boolean {
  const list = activeShortcutList();
  if (!list) return false;
  const selector = {
    f: "[data-shortcut-filter]",
    x: "[data-shortcut-clear]",
    "[": "[data-shortcut-previous]",
    "]": "[data-shortcut-next]",
  }[key];
  const control = list.querySelector<HTMLElement>(selector);
  if (!control || !visible(control) || control.matches(":disabled, [aria-disabled='true']"))
    return false;
  if (key === "f") control.focus();
  else control.click();
  return true;
}
