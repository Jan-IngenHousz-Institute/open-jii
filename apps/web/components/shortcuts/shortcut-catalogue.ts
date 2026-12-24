import { ASSISTANT_OPEN_EVENT } from "@/components/assistant/assistant-events";
import { iconMap } from "@/components/navigation/navigation-config";
import { NOTIFICATION_BELL_OPEN_EVENT } from "@/components/notifications/notifications-popover";
import { WHATS_NEW_OPEN_EVENT } from "@/components/whats-new/whats-new-shared";
import { Keyboard, MessageCircle, Send, Sparkles } from "lucide-react";
import type * as React from "react";

import type { CreateSection } from "./create-request";
import { CHEATSHEET_OPEN_EVENT } from "./shortcut-events";

export type ShortcutScope = "goTo" | "section" | "list" | "dataTable" | "global";

export const SHORTCUT_SCOPES: readonly ShortcutScope[] = [
  "goTo",
  "section",
  "list",
  "dataTable",
  "global",
];

/** `MOD_KEY` stands for ⌘ or Ctrl, which only the browser can tell. */
export const MOD_KEY = "Mod";

export type ShortcutTarget =
  | { kind: "path"; path: string }
  | { kind: "event"; event: string }
  | { kind: "create"; section: CreateSection };

export interface PaletteItem {
  id: string;
  labelKey: string;
  group: "pages" | "actions";
  icon: React.ComponentType<{ className?: string }>;
}

interface KeyedBase {
  id: string;
  keys: readonly string[];
  scope: ShortcutScope;
  labelKey: string;
}

export type KeyedShortcut = KeyedBase &
  (
    | { target?: ShortcutTarget; palette?: undefined }
    | { target: ShortcutTarget; palette: PaletteItem }
  );

export interface PaletteCommand {
  id: string;
  target: ShortcutTarget;
  palette: PaletteItem;
}

export type Shortcut = KeyedShortcut | PaletteCommand;

export function isKeyedShortcut(shortcut: Shortcut): shortcut is KeyedShortcut {
  return "scope" in shortcut;
}

interface ShortcutFlags {
  calibrations: boolean;
  assistant: boolean;
}

export function shortcutsFor({
  locale,
  flags,
}: {
  locale: string;
  flags: ShortcutFlags;
}): Shortcut[] {
  const platform = `/${locale}/platform`;
  const page = (
    key: string,
    labelKey: string,
    path: string,
    palette?: Omit<PaletteItem, "group">,
  ): KeyedShortcut => ({
    id: labelKey,
    keys: ["G", key],
    scope: "goTo",
    labelKey: `shortcuts.${labelKey}`,
    target: { kind: "path", path },
    ...(palette && { palette: { ...palette, group: "pages" } }),
  });
  const create = (section: CreateSection, id: string, labelKey: string): PaletteCommand => ({
    id,
    target: { kind: "create", section },
    palette: {
      id: `action.${id}`,
      labelKey: `commandPalette.entries.${labelKey}`,
      group: "actions",
      icon: iconMap.CirclePlus,
    },
  });

  return [
    page("H", "home", platform, {
      id: "page.dashboard",
      labelKey: "commandPalette.entries.home",
      icon: iconMap.LayoutDashboard,
    }),
    page("E", "experiments", `${platform}/experiments`, {
      id: "page.experiments",
      labelKey: "commandPalette.entries.experiments",
      icon: iconMap.Leaf,
    }),
    page("W", "workbooks", `${platform}/workbooks`, {
      id: "page.workbooks",
      labelKey: "commandPalette.entries.workbooks",
      icon: iconMap.BookOpen,
    }),
    page("D", "devices", `${platform}/devices`, {
      id: "page.devices",
      labelKey: "commandPalette.entries.devices",
      icon: iconMap.RadioReceiver,
    }),
    ...(flags.calibrations
      ? [
          page("L", "calibrations", `${platform}/calibrations`, {
            id: "page.calibrations",
            labelKey: "commandPalette.entries.calibrations",
            icon: iconMap.SlidersHorizontal,
          }),
        ]
      : []),
    page("V", "archive", `${platform}/experiments-archive`, {
      id: "page.archive",
      labelKey: "commandPalette.entries.archive",
      icon: iconMap.Archive,
    }),
    page("P", "protocols", `${platform}/protocols`, {
      id: "page.protocols",
      labelKey: "commandPalette.entries.protocols",
      icon: iconMap.FileSliders,
    }),
    page("M", "macros", `${platform}/macros`, {
      id: "page.macros",
      labelKey: "commandPalette.entries.macros",
      icon: iconMap.Code,
    }),
    page("O", "organizations", `${platform}/organizations`, {
      id: "page.organizations",
      labelKey: "commandPalette.entries.organizations",
      icon: iconMap.Building2,
    }),
    page("T", "transferRequests", `${platform}/transfer-request`, {
      id: "page.transfer",
      labelKey: "commandPalette.entries.transferRequests",
      icon: Send,
    }),
    page("S", "security", `${platform}/account/security`, {
      id: "page.security",
      labelKey: "commandPalette.entries.security",
      icon: iconMap.Settings,
    }),
    page("A", "account", `${platform}/account`, {
      id: "page.account",
      labelKey: "commandPalette.entries.account",
      icon: iconMap.User,
    }),
    create("experiments", "create-experiment", "createExperiment"),
    create("protocols", "create-protocol", "createProtocol"),
    create("macros", "create-macro", "createMacro"),
    create("workbooks", "create-workbook", "createWorkbook"),
    create("organizations", "create-organization", "createOrganization"),
    create("devices", "register-device", "registerDevice"),
    {
      id: "notifications",
      keys: ["G", "N"],
      scope: "goTo",
      labelKey: "shortcuts.notifications",
      target: { kind: "event", event: NOTIFICATION_BELL_OPEN_EVENT },
    },
    {
      id: "whatsNew",
      keys: ["G", "R"],
      scope: "goTo",
      labelKey: "shortcuts.whatsNew",
      target: { kind: "event", event: WHATS_NEW_OPEN_EVENT },
      palette: {
        id: "action.whats-new",
        labelKey: "commandPalette.entries.openWhatsNew",
        group: "actions",
        icon: Sparkles,
      },
    },
    { id: "create", keys: ["C"], scope: "section", labelKey: "shortcuts.create" },
    { id: "focusSearch", keys: ["/"], scope: "section", labelKey: "shortcuts.focusSearch" },
    { id: "focusFilters", keys: ["F"], scope: "list", labelKey: "shortcuts.focusFilters" },
    { id: "clearFilters", keys: ["X"], scope: "list", labelKey: "shortcuts.clearFilters" },
    { id: "previousPage", keys: ["["], scope: "list", labelKey: "shortcuts.previousPage" },
    { id: "nextPage", keys: ["]"], scope: "list", labelKey: "shortcuts.nextPage" },
    {
      id: "tablePreviousPage",
      keys: ["←"],
      scope: "dataTable",
      labelKey: "shortcuts.previousPage",
    },
    { id: "tableNextPage", keys: ["→"], scope: "dataTable", labelKey: "shortcuts.nextPage" },
    {
      id: "commandPalette",
      keys: [MOD_KEY, "K"],
      scope: "global",
      labelKey: "shortcuts.commandPalette",
    },
    {
      id: "toggleSidebar",
      keys: [MOD_KEY, "B"],
      scope: "global",
      labelKey: "shortcuts.toggleSidebar",
    },
    ...(flags.assistant
      ? [
          {
            id: "assistant",
            keys: [MOD_KEY, "J"],
            scope: "global" as const,
            labelKey: "shortcuts.assistant",
            target: { kind: "event" as const, event: ASSISTANT_OPEN_EVENT },
            palette: {
              id: "action.assistant",
              labelKey: "commandPalette.entries.assistant",
              group: "actions" as const,
              icon: MessageCircle,
            },
          },
        ]
      : []),
    {
      id: "openSheet",
      keys: ["?"],
      scope: "global",
      labelKey: "shortcuts.openSheet",
      target: { kind: "event", event: CHEATSHEET_OPEN_EVENT },
      palette: {
        id: "action.cheatsheet",
        labelKey: "commandPalette.entries.showKeyboardShortcuts",
        group: "actions",
        icon: Keyboard,
      },
    },
    { id: "close", keys: ["Esc"], scope: "global", labelKey: "shortcuts.close" },
  ];
}

export function shortcutById(shortcuts: readonly Shortcut[], id: string): KeyedShortcut {
  const shortcut = shortcuts.filter(isKeyedShortcut).find((candidate) => candidate.id === id);
  if (!shortcut) throw new Error(`No shortcut "${id}" in the catalogue.`);
  return shortcut;
}
