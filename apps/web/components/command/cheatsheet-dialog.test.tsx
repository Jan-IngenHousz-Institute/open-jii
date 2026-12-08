import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { CHEATSHEET_OPEN_EVENT } from "@/components/shortcuts/shortcut-events";
import { act, render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { CheatsheetDialog } from "./cheatsheet-dialog";

function openSheet(isCalibrationEnabled: boolean) {
  render(
    <CalibrationFlagProvider isEnabled={isCalibrationEnabled}>
      <CheatsheetDialog />
    </CalibrationFlagProvider>,
  );
  void act(() => window.dispatchEvent(new Event(CHEATSHEET_OPEN_EVENT)));
}

describe("CheatsheetDialog", () => {
  it("lists navigation, list, table, and global shortcuts by scope", () => {
    openSheet(true);
    expect(screen.getByText("shortcuts.title")).toBeInTheDocument();
    expect(screen.getByText("shortcuts.scopeGoTo")).toBeInTheDocument();
    expect(screen.getByText("shortcuts.scopeList")).toBeInTheDocument();
    expect(screen.getByText("shortcuts.scopeDataTable")).toBeInTheDocument();
    expect(screen.getByText("shortcuts.calibrations")).toBeInTheDocument();
    expect(screen.getByText("shortcuts.whatsNew")).toBeInTheDocument();
    expect(screen.getAllByText("shortcuts.previousPage")).toHaveLength(2);
  });

  it("omits calibrations when the feature is disabled", () => {
    openSheet(false);
    expect(screen.queryByText("shortcuts.calibrations")).toBeNull();
  });
});
