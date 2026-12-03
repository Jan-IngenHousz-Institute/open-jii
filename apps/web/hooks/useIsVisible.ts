import { focusManager } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

const subscribeToFocus = (onChange: () => void) => focusManager.subscribe(onChange);

const isFocused = () => focusManager.isFocused();

/**
 * Whether the tab is visible, as the query client tracks it, so a page stops following data while
 * nobody can see it. True on the server.
 */
export function useIsVisible(): boolean {
  return useSyncExternalStore(subscribeToFocus, isFocused, () => true);
}
