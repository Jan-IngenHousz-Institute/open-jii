import type * as React from "react";

export interface PaletteEntry {
  id: string;
  labelKey: string;
  group: "pages" | "actions";
  icon?: React.ComponentType<{ className?: string }>;
  shortcut?: string;
  run: () => void;
}
