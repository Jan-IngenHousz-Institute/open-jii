import { createExperiment, createExperimentAccess, createExportRecord } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { DataExportModal } from "../data-export-modal";

vi.mock("../steps/export-list-step", () => ({
  ExportListStep: ({
    onCreateExport,
    onClose,
    creationStatus,
  }: {
    experimentId: string;
    tableName: string;
    onCreateExport: (format: string) => void;
    onClose: () => void;
    creationStatus: string;
  }) => (
    <div>
      <p>{creationStatus}</p>
      <button onClick={() => onCreateExport("csv")}>Create CSV Export</button>
      <button data-testid="step-close" onClick={onClose}>
        Close Step
      </button>
    </div>
  ),
}));

function mountExportHandlers(initiateOverrides?: {
  status?: 201 | 400 | 403 | 404 | 500;
  body?: unknown;
  delay?: number | "infinite";
}) {
  const spy = server.mount(contract.experiments.initiateExport, {
    body: createExportRecord({ status: "queued" }),
    ...initiateOverrides,
  });
  server.mount(contract.experiments.listExports, { body: { exports: [] } });
  return spy;
}

function mountAccess({ canManage }: { canManage: boolean }) {
  const access = createExperimentAccess({ isAdmin: canManage });
  server.mount(contract.experiments.getExperimentAccess, {
    body: { ...access, capabilities: { ...access.capabilities, canManage } },
  });
}

describe("DataExportModal", () => {
  const onOpenChange = vi.fn();
  const defaultProps = {
    experimentId: "test-experiment-123",
    tableName: "raw_data",
    open: true,
    onOpenChange,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders modal with title when open", () => {
    render(<DataExportModal {...defaultProps} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("experimentData.exportModal.title")).toBeInTheDocument();
  });

  it("does not render modal when closed", () => {
    render(<DataExportModal {...defaultProps} open={false} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows idle creationStatus initially", () => {
    render(<DataExportModal {...defaultProps} />);
    expect(screen.getByText("idle")).toBeInTheDocument();
  });

  it("sets creationStatus to creating then success on export", async () => {
    const spy = mountExportHandlers();

    render(<DataExportModal {...defaultProps} />);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Create CSV Export" }));

    // synchronously), so the status has already transitioned through
    // "creating" → "success".
    await waitFor(() => {
      expect(screen.getByText("success")).toBeInTheDocument();
    });

    expect(spy.callCount).toBe(1);
    expect(spy.body).toEqual({ tableName: "raw_data", format: "csv" });
    expect(vi.mocked(toast)).toHaveBeenCalledWith({
      description: "experimentData.exportModal.creationSuccess",
    });
  });

  it("resets creationStatus to idle after success delay", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mountExportHandlers();

    render(<DataExportModal {...defaultProps} />);

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    await user.click(screen.getByRole("button", { name: "Create CSV Export" }));

    await waitFor(() => {
      expect(screen.getByText("success")).toBeInTheDocument();
    });

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(screen.getByText("idle")).toBeInTheDocument();
  });

  it("shows error toast on failure and resets to idle", async () => {
    mountExportHandlers({
      status: 400,
      body: { message: "Something went wrong" },
    });

    render(<DataExportModal {...defaultProps} />);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Create CSV Export" }));

    await waitFor(() => {
      expect(vi.mocked(toast)).toHaveBeenCalledWith({
        description: "Something went wrong",
        variant: "destructive",
      });
    });

    expect(screen.getByText("idle")).toBeInTheDocument();
  });

  it("closes modal when close button is clicked", async () => {
    render(<DataExportModal {...defaultProps} />);
    const user = userEvent.setup();
    await user.click(screen.getByTestId("step-close"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("forwards the anonymize override and surfaces the divergence badge when the user flips the checkbox", async () => {
    const initiateSpy = mountExportHandlers();
    server.mount(contract.experiments.getExperiment, {
      body: createExperiment({ anonymizeContributors: false }),
    });
    mountAccess({ canManage: true });

    render(<DataExportModal {...defaultProps} />);
    const user = userEvent.setup();

    const checkbox = await screen.findByRole("checkbox", {
      name: /exportModal\.anonymizeContributors/,
    });
    await waitFor(() => expect(checkbox).not.toBeDisabled());
    await user.click(checkbox);

    expect(screen.getByText(/exportModal\.overridingDefault/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Create CSV Export" }));

    await waitFor(() => expect(initiateSpy.callCount).toBe(1));
    expect(initiateSpy.body).toEqual({
      tableName: "raw_data",
      format: "csv",
      anonymizeContributors: true,
    });
  });

  it("locks the checkbox for a reader of an experiment that anonymizes, and says why", async () => {
    const initiateSpy = mountExportHandlers();
    server.mount(contract.experiments.getExperiment, {
      body: createExperiment({ anonymizeContributors: true }),
    });
    mountAccess({ canManage: false });

    render(<DataExportModal {...defaultProps} />);
    const user = userEvent.setup();

    expect(
      await screen.findByText("experimentData.exportModal.anonymityRequired"),
    ).toBeInTheDocument();
    const checkbox = screen.getByRole("checkbox", {
      name: /exportModal\.anonymizeContributors/,
    });
    expect(checkbox).toBeChecked();
    expect(checkbox).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Create CSV Export" }));

    await waitFor(() => expect(initiateSpy.callCount).toBe(1));
    expect(initiateSpy.body).toEqual({ tableName: "raw_data", format: "csv" });
  });

  it("lets a manager export contributor names when the experiment anonymizes", async () => {
    const initiateSpy = mountExportHandlers();
    server.mount(contract.experiments.getExperiment, {
      body: createExperiment({ anonymizeContributors: true }),
    });
    mountAccess({ canManage: true });

    render(<DataExportModal {...defaultProps} />);
    const user = userEvent.setup();

    const checkbox = await screen.findByRole("checkbox", {
      name: /exportModal\.anonymizeContributors/,
    });
    await waitFor(() => expect(checkbox).not.toBeDisabled());
    expect(checkbox).toBeChecked();
    expect(screen.queryByText("experimentData.exportModal.anonymityRequired")).toBeNull();
    await user.click(checkbox);
    await user.click(screen.getByRole("button", { name: "Create CSV Export" }));

    await waitFor(() => expect(initiateSpy.callCount).toBe(1));
    expect(initiateSpy.body).toEqual({
      tableName: "raw_data",
      format: "csv",
      anonymizeContributors: false,
    });
  });

  it("lets a reader choose anonymity when the experiment does not anonymize", async () => {
    mountExportHandlers();
    server.mount(contract.experiments.getExperiment, {
      body: createExperiment({ anonymizeContributors: false }),
    });
    mountAccess({ canManage: false });

    render(<DataExportModal {...defaultProps} />);

    const checkbox = await screen.findByRole("checkbox", {
      name: /exportModal\.anonymizeContributors/,
    });
    await waitFor(() => expect(checkbox).not.toBeDisabled());
    expect(checkbox).not.toBeChecked();
    expect(screen.queryByText("experimentData.exportModal.anonymityRequired")).toBeNull();
  });

  it("resets creationStatus when modal closes and reopens", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mountExportHandlers();

    const { rerender } = render(<DataExportModal {...defaultProps} open={true} />);

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
    await user.click(screen.getByRole("button", { name: "Create CSV Export" }));

    await waitFor(() => {
      expect(screen.getByText("success")).toBeInTheDocument();
    });

    rerender(<DataExportModal {...defaultProps} open={false} />);
    act(() => {
      vi.advanceTimersByTime(350);
    });

    rerender(<DataExportModal {...defaultProps} open={true} />);
    expect(screen.getByText("idle")).toBeInTheDocument();
  });
});
