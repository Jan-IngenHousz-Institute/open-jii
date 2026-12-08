interface Row {
  keys: string[];
  labelKey: string;
}

interface Section {
  titleKey: string;
  rows: Row[];
}

export function buildSections(mod: string, isCalibrationEnabled: boolean): Section[] {
  return [
    {
      titleKey: "shortcuts.scopeGoTo",
      rows: [
        { keys: ["G", "H"], labelKey: "shortcuts.home" },
        { keys: ["G", "E"], labelKey: "shortcuts.experiments" },
        { keys: ["G", "V"], labelKey: "shortcuts.archive" },
        { keys: ["G", "D"], labelKey: "shortcuts.devices" },
        ...(isCalibrationEnabled ? [{ keys: ["G", "L"], labelKey: "shortcuts.calibrations" }] : []),
        { keys: ["G", "W"], labelKey: "shortcuts.workbooks" },
        { keys: ["G", "P"], labelKey: "shortcuts.protocols" },
        { keys: ["G", "M"], labelKey: "shortcuts.macros" },
        { keys: ["G", "O"], labelKey: "shortcuts.organizations" },
        { keys: ["G", "T"], labelKey: "shortcuts.transferRequests" },
        { keys: ["G", "S"], labelKey: "shortcuts.security" },
        { keys: ["G", "A"], labelKey: "shortcuts.account" },
        { keys: ["G", "N"], labelKey: "shortcuts.notifications" },
        { keys: ["G", "R"], labelKey: "shortcuts.whatsNew" },
      ],
    },
    {
      titleKey: "shortcuts.scopeSection",
      rows: [
        { keys: ["C"], labelKey: "shortcuts.create" },
        { keys: ["/"], labelKey: "shortcuts.focusSearch" },
      ],
    },
    {
      titleKey: "shortcuts.scopeList",
      rows: [
        { keys: ["F"], labelKey: "shortcuts.focusFilters" },
        { keys: ["X"], labelKey: "shortcuts.clearFilters" },
        { keys: ["["], labelKey: "shortcuts.previousPage" },
        { keys: ["]"], labelKey: "shortcuts.nextPage" },
      ],
    },
    {
      titleKey: "shortcuts.scopeDataTable",
      rows: [
        { keys: ["←"], labelKey: "shortcuts.previousPage" },
        { keys: ["→"], labelKey: "shortcuts.nextPage" },
      ],
    },
    {
      titleKey: "shortcuts.scopeGlobal",
      rows: [
        { keys: [mod, "K"], labelKey: "shortcuts.commandPalette" },
        { keys: [mod, "B"], labelKey: "shortcuts.toggleSidebar" },
        { keys: ["?"], labelKey: "shortcuts.openSheet" },
        { keys: ["Esc"], labelKey: "shortcuts.close" },
      ],
    },
  ];
}
