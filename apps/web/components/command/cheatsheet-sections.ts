import {
  isKeyedShortcut,
  MOD_KEY,
  SHORTCUT_SCOPES,
} from "@/components/shortcuts/shortcut-catalogue";
import type { Shortcut, ShortcutScope } from "@/components/shortcuts/shortcut-catalogue";

interface Row {
  keys: string[];
  labelKey: string;
}

interface Section {
  titleKey: string;
  rows: Row[];
}

const TITLE_KEYS: Record<ShortcutScope, string> = {
  goTo: "shortcuts.scopeGoTo",
  section: "shortcuts.scopeSection",
  list: "shortcuts.scopeList",
  dataTable: "shortcuts.scopeDataTable",
  global: "shortcuts.scopeGlobal",
};

export function buildSections(shortcuts: readonly Shortcut[], mod: string): Section[] {
  return SHORTCUT_SCOPES.map((scope) => ({
    titleKey: TITLE_KEYS[scope],
    rows: shortcuts.filter(isKeyedShortcut).flatMap((shortcut) =>
      shortcut.scope === scope
        ? [
            {
              keys: shortcut.keys.map((key) => (key === MOD_KEY ? mod : key)),
              labelKey: shortcut.labelKey,
            },
          ]
        : [],
    ),
  }));
}
