import type { Hotkey } from "@tanstack/react-hotkeys";

import type { ShortcutTarget } from "./shortcut-catalogue";

export interface GoToShortcut {
  key: Hotkey;
  label: string;
  target: ShortcutTarget;
}
