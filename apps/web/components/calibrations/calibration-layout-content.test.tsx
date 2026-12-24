import type { AutosaveStatus } from "@/hooks/useAutosave";
import { createCalibrationDefinitionDetail } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import {
  AutosaveStatusProvider,
  useReportAutosaveStatus,
} from "../shared/autosave/autosave-status-context";
import { CalibrationLayoutContent } from "./calibration-layout-content";

/** Stands for the document below the layout, which is what knows whether it is saving. */
function Body({ status }: { status: AutosaveStatus | null }) {
  useReportAutosaveStatus({ status, error: null });
  return <p>body</p>;
}

function renderLayout(isDraft: boolean, status: AutosaveStatus | null = "idle") {
  const definition = createCalibrationDefinitionDetail({ name: "PAR bench", isDraft });

  render(
    <AutosaveStatusProvider>
      <CalibrationLayoutContent
        definitionId={definition.id}
        definition={definition}
        showTabs={false}
      >
        <Body status={status} />
      </CalibrationLayoutContent>
    </AutosaveStatusProvider>,
  );
}

describe("CalibrationLayoutContent", () => {
  it("marks a draft beside its name", () => {
    renderLayout(true);
    expect(screen.getByText("iot.calibration.detail.draftBadge")).toBeInTheDocument();
  });

  it("shows no Draft badge on a released definition", () => {
    renderLayout(false);
    expect(screen.queryByText("iot.calibration.detail.draftBadge")).toBeNull();
  });

  it("renames a draft in place, however often it has run", async () => {
    renderLayout(true);

    await userEvent.click(screen.getByText("PAR bench"));

    expect(screen.getByDisplayValue("PAR bench")).toBeInTheDocument();
    expect(screen.getByText("autosave.saved")).toBeInTheDocument();
  });

  // The server refuses every edit once the definition is released, and the name is an edit
  // like any other.
  it("will not rename a released definition", async () => {
    renderLayout(false);

    await userEvent.click(screen.getByText("PAR bench"));

    expect(screen.queryByDisplayValue("PAR bench")).toBeNull();
    // Nothing on the page saves, so reporting that everything is saved says nothing true.
    expect(screen.queryByText("autosave.saved")).toBeNull();
  });

  it("says nothing while the document below reports no save state", () => {
    // A draft that will not validate is not saving and is not saved.
    renderLayout(true, null);

    expect(screen.queryByText("autosave.saved")).toBeNull();
  });

  it("marks a private calibration Private beside its name", () => {
    const definition = createCalibrationDefinitionDetail({ visibility: "private" });

    render(
      <CalibrationLayoutContent
        definitionId={definition.id}
        definition={definition}
        showTabs={false}
      >
        <p>body</p>
      </CalibrationLayoutContent>,
    );

    expect(screen.getByText("resourceVisibility.privateStatus")).toBeInTheDocument();
  });

  it("gives its author a Collaborators tab at the calibration's own route", () => {
    const definition = createCalibrationDefinitionDetail({ visibility: "private" });

    render(
      <CalibrationLayoutContent definitionId={definition.id} definition={definition}>
        <p>body</p>
      </CalibrationLayoutContent>,
    );

    expect(screen.getByRole("tab", { name: "sharing.collaboratorsTab" })).toHaveAttribute(
      "href",
      `/en-US/platform/calibrations/${definition.id}/collaborators`,
    );
  });
});
