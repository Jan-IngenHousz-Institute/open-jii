import type { HotkeyChord } from "@tanstack/react-hotkeys";

import type { ShortcutTarget } from "./shortcut-catalogue";

export interface GoToShortcut {
  key: HotkeyChord;
  label: string;
  target: ShortcutTarget;
}
