import { render, screen } from "@/test/test-utils";
import { usePathname } from "next/navigation";
import { describe, expect, it, vi } from "vitest";

import { CalibrationDetailTabs } from "./calibration-detail-tabs";

const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";
const DETAIL_PATH = `/en-US/platform/calibrations/${DEFINITION_ID}`;

function renderTabs(rights: { canShare: boolean; canLeave: boolean }) {
  render(
    <CalibrationDetailTabs definitionId={DEFINITION_ID} {...rights}>
      <p>The calibration</p>
    </CalibrationDetailTabs>,
  );
}

describe("CalibrationDetailTabs", () => {
  it("gives a reader without share or leave rights Overview and Runs", () => {
    renderTabs({ canShare: false, canLeave: false });

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "common.overview",
      "iot.calibration.runsTab.tab",
    ]);
    expect(screen.getByRole("tab", { name: "iot.calibration.runsTab.tab" })).toHaveAttribute(
      "href",
      `${DETAIL_PATH}/runs`,
    );
    expect(screen.getByText("The calibration")).toBeInTheDocument();
  });

  it.each([
    ["share", { canShare: true, canLeave: false }],
    ["leave", { canShare: false, canLeave: true }],
  ])("keeps Collaborators for a reader with %s rights", (_right, rights) => {
    renderTabs(rights);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "common.overview",
      "iot.calibration.runsTab.tab",
      "sharing.collaboratorsTab",
    ]);
    expect(screen.getByRole("tab", { name: "common.overview" })).toHaveAttribute(
      "href",
      DETAIL_PATH,
    );
    expect(screen.getByRole("tab", { name: "sharing.collaboratorsTab" })).toHaveAttribute(
      "href",
      `${DETAIL_PATH}/collaborators`,
    );
  });

  it.each([
    [DETAIL_PATH, "common.overview"],
    [`${DETAIL_PATH}/runs`, "iot.calibration.runsTab.tab"],
    [`${DETAIL_PATH}/collaborators`, "sharing.collaboratorsTab"],
  ])("marks the tab of %s active", (pathname, active) => {
    vi.mocked(usePathname).mockReturnValue(pathname);

    renderTabs({ canShare: true, canLeave: false });

    expect(screen.getByRole("tab", { name: active })).toHaveAttribute("data-state", "active");
  });
});
