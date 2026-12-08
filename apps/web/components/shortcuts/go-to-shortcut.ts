import type { Hotkey } from "@tanstack/react-hotkeys";

export interface GoToShortcut {
  key: Hotkey;
  label: string;
  path?: string;
  action?: () => void;
}
