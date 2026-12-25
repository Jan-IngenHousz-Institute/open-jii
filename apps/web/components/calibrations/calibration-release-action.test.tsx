import {
  AutosaveStatusProvider,
  useReportAutosaveStatus,
} from "@/components/shared/autosave/autosave-status-context";
import { createCalibrationDefinitionDetail } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { CalibrationReleaseAction } from "./calibration-release-action";

type AutosaveReport = Parameters<typeof useReportAutosaveStatus>[0];

/** Stands in for the definition page, which reports how its autosave stands. */
function PageWithAutosave({ report }: { report: AutosaveReport }) {
  useReportAutosaveStatus(report);
  return null;
}

const RELEASED_VERSION = {
  id: "22222222-2222-4222-8222-222222222222",
  version: 1,
  captureProcedure: { instruments: [{ role: "dut" }], steps: [] },
  script: "submit({})",
  outputSchema: { blocks: {} },
  minFirmwareVersion: null,
  createdBy: "33333333-3333-4333-8333-333333333333",
  createdAt: "2026-12-20T10:00:00.000Z",
};

describe("CalibrationReleaseAction", () => {
  it("says how many test runs the draft has, then releases it after a confirm", async () => {
    const definition = createCalibrationDefinitionDetail({ testRunCount: 2, hasTestRuns: true });
    const release = server.mount(contract.iot.releaseCalibrationDefinition, {
      status: 201,
      body: { ...RELEASED_VERSION, definitionId: definition.id },
    });
    const user = userEvent.setup();

    render(<CalibrationReleaseAction definition={definition} />);

    await user.click(screen.getByRole("button", { name: "iot.calibration.detail.release" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("iot.calibration.detail.releaseTitle")).toBeInTheDocument();
    expect(within(dialog).getByText("iot.calibration.detail.releaseHint:2")).toBeInTheDocument();
    await user.click(within(dialog).getByText("iot.calibration.detail.release"));

    await vi.waitFor(() => {
      expect(release.calls).toHaveLength(1);
    });
    expect(release.params.definitionId).toBe(definition.id);
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
  });

  // Releasing needs no test run: a lab may release a calibration it proved elsewhere.
  it("releases a draft that has no test runs", async () => {
    const definition = createCalibrationDefinitionDetail({ testRunCount: 0 });
    server.mount(contract.iot.releaseCalibrationDefinition, {
      status: 201,
      body: { ...RELEASED_VERSION, definitionId: definition.id },
    });
    const user = userEvent.setup();

    render(<CalibrationReleaseAction definition={definition} />);

    await user.click(screen.getByRole("button", { name: "iot.calibration.detail.release" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("iot.calibration.detail.releaseHint:0")).toBeInTheDocument();
    expect(within(dialog).getByText("iot.calibration.detail.release")).toBeEnabled();
  });

  // Someone who may edit but not manage it is answered no count.
  it.each([
    { hasTestRuns: true, hint: "iot.calibration.detail.releaseHintUncounted" },
    { hasTestRuns: false, hint: "iot.calibration.detail.releaseHint:0" },
  ])("says whether there are test runs to an editor without the count", async (given) => {
    const user = userEvent.setup();
    render(
      <CalibrationReleaseAction
        definition={createCalibrationDefinitionDetail({
          runCount: null,
          testRunCount: null,
          hasTestRuns: given.hasTestRuns,
        })}
      />,
    );

    await user.click(screen.getByRole("button", { name: "iot.calibration.detail.release" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(given.hint)).toBeInTheDocument();
  });

  // What is saved is frozen for good, so anything on the page that is not saved would be lost.
  const UNSAVED: { page: string; report: AutosaveReport }[] = [
    {
      page: "an edit waits to save",
      report: { status: "dirty", hasUnsavedChanges: true, error: null },
    },
    {
      page: "an edit is saving",
      report: { status: "saving", hasUnsavedChanges: false, error: null },
    },
    {
      page: "the draft cannot be saved",
      report: { status: null, hasUnsavedChanges: true, error: null },
    },
    {
      page: "the last save failed",
      report: { status: "error", hasUnsavedChanges: true, error: new Error("offline") },
    },
  ];

  it.each(UNSAVED)("cannot release while $page", ({ report }) => {
    render(
      <AutosaveStatusProvider>
        <PageWithAutosave report={report} />
        <CalibrationReleaseAction definition={createCalibrationDefinitionDetail()} />
      </AutosaveStatusProvider>,
    );

    expect(screen.getByRole("button", { name: "iot.calibration.detail.release" })).toBeDisabled();
  });

  it("can release a draft whose edits are all saved", () => {
    render(
      <AutosaveStatusProvider>
        <PageWithAutosave report={{ status: "idle", hasUnsavedChanges: false, error: null }} />
        <CalibrationReleaseAction definition={createCalibrationDefinitionDetail()} />
      </AutosaveStatusProvider>,
    );

    expect(screen.getByRole("button", { name: "iot.calibration.detail.release" })).toBeEnabled();
  });

  // Another tab may have released it first; the server refuses and the dialog closes on that.
  it("closes the dialog when the server refuses, and says what failed", async () => {
    const release = server.mount(contract.iot.releaseCalibrationDefinition, {
      status: 409,
      body: { code: "CONFLICT", message: "This draft is already released" },
    });
    const user = userEvent.setup();

    render(<CalibrationReleaseAction definition={createCalibrationDefinitionDetail()} />);

    await user.click(screen.getByRole("button", { name: "iot.calibration.detail.release" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByText("iot.calibration.detail.release"));

    await vi.waitFor(() => {
      expect(release.calls).toHaveLength(1);
    });
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(toast).toHaveBeenCalledWith({
      title: "iot.calibration.detail.releaseError",
      description: "This draft is already released",
      variant: "destructive",
    });
  });

  it("titles the failure when the request never reached the server", async () => {
    server.use(
      http.post("*/calibration-definitions/:definitionId/versions", () => HttpResponse.error()),
    );
    const user = userEvent.setup();

    render(<CalibrationReleaseAction definition={createCalibrationDefinitionDetail()} />);

    await user.click(screen.getByRole("button", { name: "iot.calibration.detail.release" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByText("iot.calibration.detail.release"));

    await waitFor(() => {
      expect(toast).toHaveBeenLastCalledWith({
        title: "iot.calibration.detail.releaseError",
        description: "errors.unreachable",
        variant: "destructive",
      });
    });
  });
});
