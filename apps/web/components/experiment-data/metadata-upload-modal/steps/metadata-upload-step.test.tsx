import type * as ParseMetadataImport from "@/components/metadata-table/utils/parse-metadata-import";
import { act, fireEvent, render, screen, waitFor, within } from "@/test/test-utils";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as UiUtils from "@repo/ui/lib/utils";

import { MetadataUploadStep } from "./metadata-upload-step";

const mockParseClipboard = vi.fn();
const mockParseClipboardText = vi.fn();
const mockParseFile = vi.fn();
const mockMutateAsync = vi.fn();
const mockUpdateMutateAsync = vi.fn();
const mockDeleteMutateAsync = vi.fn();
let mockExistingMetadata: unknown[] = [];

vi.mock("@/components/metadata-table/metadata-table", () => ({
  MetadataTable: (props: {
    columns: { id: string; name: string }[];
    rows: unknown[];
    identifierColumnId: string | null;
    onUpdateCell: (rowId: string, columnId: string, value: string | number | null) => void;
    onDeleteRow: (rowId: string) => void;
    onDeleteColumn: (columnId: string) => void;
    onRenameColumn: (columnId: string, newName: string) => void;
    onSetIdentifierColumn: (columnId: string | null) => void;
  }) => (
    <div data-testid="metadata-table">
      <span data-testid="table-col-count">{props.columns.length}</span>
      {props.columns.map((col) => (
        <span key={col.id} data-testid="table-col-name">
          {col.name}
        </span>
      ))}
      <span data-testid="table-row-count">{props.rows.length}</span>
      <button
        data-testid="update-cell"
        onClick={() => props.onUpdateCell("row_0", "col_0", "new")}
      />
      <button data-testid="delete-row" onClick={() => props.onDeleteRow("row_0")} />
      <button data-testid="delete-column" onClick={() => props.onDeleteColumn("col_0")} />
      <button
        data-testid="rename-column"
        onClick={() => props.onRenameColumn("col_0", "Renamed")}
      />
      <button data-testid="set-identifier" onClick={() => props.onSetIdentifierColumn("col_0")} />
    </div>
  ),
}));

vi.mock("@/components/metadata-table/utils/parse-metadata-import", () => ({
  parseClipboard: (...args: unknown[]) => mockParseClipboard(...args) as unknown,
  parseClipboardText: (...args: unknown[]) => mockParseClipboardText(...args) as unknown,
  parseFile: (...args: unknown[]) => mockParseFile(...args) as unknown,
}));

let mockFlowData: unknown = null;
let mockSelectOnValueChange: ((value: string) => void) | undefined;
vi.mock("@/hooks/experiment/useExperimentFlow/useExperimentFlow", () => ({
  useExperimentFlow: () => ({ data: mockFlowData, isLoading: false, error: null }),
}));

vi.mock("@/hooks/experiment/useExperimentMetadataCreate/useExperimentMetadataCreate", () => ({
  useExperimentMetadataCreate: () => ({ mutateAsync: mockMutateAsync, isPending: false }),
}));

vi.mock("@/hooks/experiment/useExperimentMetadataUpdate/useExperimentMetadataUpdate", () => ({
  useExperimentMetadataUpdate: () => ({ mutateAsync: mockUpdateMutateAsync, isPending: false }),
}));

vi.mock("@/hooks/experiment/useExperimentMetadataDelete/useExperimentMetadataDelete", () => ({
  useExperimentMetadataDelete: () => ({ mutateAsync: mockDeleteMutateAsync, isPending: false }),
}));

vi.mock("@/hooks/experiment/useExperimentMetadata/useExperimentMetadata", () => ({
  useExperimentMetadata: () => ({
    data: mockExistingMetadata,
    isLoading: false,
    error: null,
  }),
}));

// Stub UI components - this test validates data flow via data-testid callbacks
// on mocked MetadataTable, so Radix Select/Input must be simplified.
vi.mock("@repo/ui/components/button", () => ({
  Button: ({
    children,
    disabled,
    onClick,
    "aria-label": ariaLabel,
  }: {
    children: React.ReactNode;
    disabled?: boolean;
    onClick?: () => void;
    "aria-label"?: string;
  }) => (
    <button aria-label={ariaLabel} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
}));

vi.mock("@repo/ui/components/dialog", () => ({
  DialogBody: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="dialog-body">{children}</div>
  ),
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@repo/ui/components/input", () => ({
  Input: React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
    function Input(props, ref) {
      return <input ref={ref} data-testid={props.id} {...props} />;
    },
  ),
}));

vi.mock("@repo/ui/components/label", () => ({
  Label: ({ children, ...props }: { children: React.ReactNode; htmlFor?: string }) => (
    <label {...props}>{children}</label>
  ),
}));

vi.mock("@repo/ui/components/select", () => ({
  Select: ({
    children,
    onValueChange,
    value,
    disabled,
  }: {
    children: React.ReactNode;
    onValueChange?: (v: string) => void;
    value?: string;
    disabled?: boolean;
  }) => {
    mockSelectOnValueChange = onValueChange;
    return (
      <div data-testid="select" data-value={value} data-disabled={disabled ? "true" : "false"}>
        {children}
      </div>
    );
  },
  SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ children, value }: { children: React.ReactNode; value: string }) => (
    <button
      type="button"
      data-testid={`select-item-${value}`}
      data-value={value}
      onClick={() => mockSelectOnValueChange?.(value)}
    >
      {children}
    </button>
  ),
  SelectLabel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectValue: ({ placeholder }: { placeholder?: string }) => <span>{placeholder}</span>,
}));

vi.mock("@repo/ui/components/scroll-area", () => ({
  ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@repo/ui/lib/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof UiUtils>()),
  cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
}));

const sampleData = {
  columns: [
    { id: "col_0", name: "PlotCode", type: "number" as const },
    { id: "col_1", name: "Name", type: "string" as const },
  ],
  rows: [
    { _id: "row_0", col_0: 1, col_1: "Test" },
    { _id: "row_1", col_0: 2, col_1: "Test2" },
  ],
};

const savedRecord = {
  metadataId: "11111111-1111-4111-8111-111111111111",
  experimentId: "test-experiment",
  metadata: {
    name: "Plot layout",
    columns: [{ id: "col_0", name: "plot", type: "string" }],
    rows: [],
    identifierColumnId: "col_0",
  },
  createdBy: "22222222-2222-4222-8222-222222222222",
  createdAt: "2026-09-25T09:09:24.000Z",
  updatedAt: "2026-09-25T09:09:24.000Z",
};

describe("MetadataUploadStep", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFlowData = null;
    mockExistingMetadata = [];
    mockSelectOnValueChange = undefined;
  });

  const renderStep = (props?: Partial<{ onClose: () => void }>) =>
    render(
      <MetadataUploadStep experimentId="test-experiment" onClose={props?.onClose ?? vi.fn()} />,
    );

  /** Click "Add new" to go from list view to edit view */
  function goToEditView() {
    fireEvent.click(getButton("uploadModal.metadata.addNew"));
  }

  /** Query a button by its text content, throwing if not found. */
  function getButton(text: string): HTMLButtonElement {
    const btn = screen.getByText(text).closest("button");
    if (!btn) throw new Error(`Button not found: ${text}`);
    return btn;
  }

  function getFileInput(): HTMLInputElement {
    const input = document.querySelector('input[type="file"]');
    if (!input) throw new Error("File input not found");
    return input as HTMLInputElement;
  }

  function getDropZone(): HTMLElement {
    const prompt = screen.getByText("uploadModal.metadata.importPrompt").closest("div");
    const zone = prompt?.parentElement;
    if (!zone) throw new Error("Drop zone not found");
    return zone;
  }

  const getSaveButton = () => getButton("uploadModal.metadata.saveMetadata");

  it("is disabled when no data is loaded (empty state)", () => {
    renderStep();
    goToEditView();
    expect(getSaveButton()).toBeDisabled();
  });

  it("renders the import prompt when no data is loaded", () => {
    renderStep();
    goToEditView();
    expect(screen.getByText("uploadModal.metadata.importPrompt")).toBeInTheDocument();
  });

  it("calls onClose when back button is clicked in list view", () => {
    const onClose = vi.fn();
    renderStep({ onClose });
    fireEvent.click(getButton("uploadModal.fileUpload.back"));
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps Add new outside the scrolling list so it stays in view", () => {
    mockExistingMetadata = [savedRecord];
    renderStep();
    const body = screen.getByTestId("dialog-body");

    expect(within(body).getByText("Plot layout")).toBeInTheDocument();
    expect(body).not.toContainElement(getButton("uploadModal.metadata.addNew"));
    expect(body).not.toContainElement(getButton("uploadModal.fileUpload.back"));
  });

  it("opens a saved record for editing from the list", () => {
    mockExistingMetadata = [savedRecord];
    renderStep();
    fireEvent.click(screen.getByRole("button", { name: "common.edit" }));

    expect(screen.getByTestId("metadata-name")).toHaveValue("Plot layout");
  });

  describe("file import", () => {
    it("opens the file picker when Upload File is clicked", () => {
      renderStep();
      goToEditView();
      const openPicker = vi.spyOn(getFileInput(), "click").mockImplementation(() => undefined);

      fireEvent.click(getButton("uploadModal.metadata.uploadFile"));

      expect(openPicker).toHaveBeenCalledTimes(1);
    });

    it("imports data from a file via file input", async () => {
      mockParseFile.mockResolvedValue(sampleData);
      renderStep();
      goToEditView();

      const file = new File(["ID,Name\n1,Test"], "test.csv", { type: "text/csv" });
      fireEvent.change(getFileInput(), { target: { files: [file] } });

      await waitFor(() => {
        expect(mockParseFile).toHaveBeenCalledWith(file);
      });
      expect(screen.getByTestId("metadata-table")).toBeInTheDocument();
    });

    it("auto-fills metadata name from filename", async () => {
      mockParseFile.mockResolvedValue(sampleData);
      renderStep();
      goToEditView();

      const file = new File(["ID,Name\n1,Test"], "Winter Wheat Plots.csv", { type: "text/csv" });
      fireEvent.change(getFileInput(), { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByTestId("metadata-table")).toBeInTheDocument();
      });
      const nameInput = screen.getByTestId("metadata-name");
      expect(nameInput).toHaveValue("Winter Wheat Plots");
    });

    it("shows error when file import fails", async () => {
      mockParseFile.mockRejectedValue(new Error("Unsupported file type"));
      renderStep();
      goToEditView();

      const file = new File(["data"], "test.pdf", { type: "application/pdf" });
      fireEvent.change(getFileInput(), { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByText("Unsupported file type")).toBeInTheDocument();
      });
    });

    it("shows generic error when file import throws non-Error", async () => {
      mockParseFile.mockRejectedValue("unknown error");
      renderStep();
      goToEditView();

      const file = new File(["data"], "test.csv", { type: "text/csv" });
      fireEvent.change(getFileInput(), { target: { files: [file] } });

      await waitFor(() => {
        expect(screen.getByText("Failed to import file")).toBeInTheDocument();
      });
    });

    it("does nothing when no file is selected", () => {
      renderStep();
      goToEditView();
      fireEvent.change(getFileInput(), { target: { files: [] } });
      expect(mockParseFile).not.toHaveBeenCalled();
    });
  });

  describe("clipboard paste", () => {
    it("imports data from clipboard via paste button", async () => {
      mockParseClipboard.mockResolvedValue(sampleData);
      renderStep();
      goToEditView();

      fireEvent.click(getButton("uploadModal.metadata.pasteClipboard"));

      await waitFor(() => {
        expect(mockParseClipboard).toHaveBeenCalled();
      });
      expect(screen.getByTestId("metadata-table")).toBeInTheDocument();
    });

    it("shows error when clipboard paste fails", async () => {
      mockParseClipboard.mockRejectedValue(new Error("Clipboard access denied"));
      renderStep();
      goToEditView();

      fireEvent.click(getButton("uploadModal.metadata.pasteClipboard"));

      await waitFor(() => {
        expect(screen.getByText("Clipboard access denied")).toBeInTheDocument();
      });
    });

    it("shows generic error when clipboard paste throws non-Error", async () => {
      mockParseClipboard.mockRejectedValue("unknown");
      renderStep();
      goToEditView();

      fireEvent.click(getButton("uploadModal.metadata.pasteClipboard"));

      await waitFor(() => {
        expect(screen.getByText("Failed to paste from clipboard")).toBeInTheDocument();
      });
    });

    it("handles paste event on document when no data loaded", () => {
      mockParseClipboardText.mockReturnValue(sampleData);
      renderStep();
      goToEditView();

      const event = new Event("paste", { bubbles: true }) as unknown as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: () => "ID,Name\n1,Test" },
      });
      Object.defineProperty(event, "preventDefault", { value: vi.fn() });
      act(() => {
        document.dispatchEvent(event);
      });

      expect(mockParseClipboardText).toHaveBeenCalledWith("ID,Name\n1,Test");
      expect(screen.getByTestId("metadata-table")).toBeInTheDocument();
    });

    it("shows error when paste event parsing fails", () => {
      mockParseClipboardText.mockImplementation(() => {
        throw new Error("Parse failed");
      });
      renderStep();
      goToEditView();

      const event = new Event("paste", { bubbles: true }) as unknown as ClipboardEvent;
      Object.defineProperty(event, "clipboardData", {
        value: { getData: () => "bad data" },
      });
      act(() => {
        document.dispatchEvent(event);
      });

      expect(screen.getByText("Parse failed")).toBeInTheDocument();
    });
  });

  describe("drag and drop", () => {
    it("handles file drop", async () => {
      mockParseFile.mockResolvedValue(sampleData);
      renderStep();
      goToEditView();

      const dropZone = getDropZone();
      fireEvent.dragOver(dropZone, { dataTransfer: { files: [] } });

      const file = new File(["data"], "test.csv", { type: "text/csv" });
      fireEvent.drop(dropZone, { dataTransfer: { files: [file] } });

      await waitFor(() => {
        expect(mockParseFile).toHaveBeenCalledWith(file);
      });
    });

    it("handles dragLeave", () => {
      renderStep();
      goToEditView();
      fireEvent.dragLeave(getDropZone(), { dataTransfer: { files: [] } });
      expect(screen.getByText("uploadModal.metadata.importPrompt")).toBeInTheDocument();
    });
  });

  describe("data loaded state", () => {
    const loadData = async () => {
      mockParseClipboard.mockResolvedValue(sampleData);
      renderStep();
      goToEditView();
      fireEvent.click(getButton("uploadModal.metadata.pasteClipboard"));
      await screen.findByTestId("metadata-table");
    };

    it("shows metadata table after data import", async () => {
      await loadData();
      expect(screen.getByTestId("metadata-table")).toBeInTheDocument();
      expect(screen.queryByText("uploadModal.metadata.importPrompt")).not.toBeInTheDocument();
    });

    it("shows row count after import", async () => {
      await loadData();
      expect(screen.getByText("uploadModal.metadata.rowCount")).toBeInTheDocument();
    });

    it("clears data when clear button is clicked", async () => {
      await loadData();
      fireEvent.click(getButton("uploadModal.metadata.clearData"));
      expect(screen.getByText("uploadModal.metadata.importPrompt")).toBeInTheDocument();
    });

    it("handles cell update", async () => {
      await loadData();
      fireEvent.click(screen.getByTestId("update-cell"));
    });

    it("handles row deletion", async () => {
      await loadData();
      fireEvent.click(screen.getByTestId("delete-row"));
      expect(screen.getByTestId("table-row-count").textContent).toBe("1");
    });

    it("handles column deletion", async () => {
      await loadData();
      fireEvent.click(screen.getByTestId("delete-column"));
      expect(screen.getByTestId("table-col-count").textContent).toBe("1");
    });

    it("handles column rename", async () => {
      await loadData();
      fireEvent.click(screen.getByTestId("rename-column"));
    });

    it("handles identifier column setting", async () => {
      await loadData();
      fireEvent.click(screen.getByTestId("set-identifier"));
    });

    it("explains how to choose the identifier column once data is imported", async () => {
      await loadData();
      expect(screen.getByText("uploadModal.metadata.identifierHint")).toBeInTheDocument();
    });

    it("keeps Save outside the scrolling body so it stays in view", async () => {
      await loadData();
      const body = screen.getByTestId("dialog-body");

      expect(within(body).getByTestId("metadata-name")).toBeInTheDocument();
      expect(within(body).getByTestId("metadata-table")).toBeInTheDocument();
      expect(within(body).queryByText("uploadModal.metadata.saveMetadata")).not.toBeInTheDocument();
      expect(getSaveButton()).toBeInTheDocument();
    });

    it("does not show the identifier hint on the empty drop zone", () => {
      renderStep();
      goToEditView();
      expect(screen.getByText("uploadModal.metadata.importPrompt")).toBeInTheDocument();
      expect(screen.queryByText("uploadModal.metadata.identifierHint")).not.toBeInTheDocument();
    });

    it("imports a header with a space as an underscored name that passes validation", async () => {
      const { parseClipboardText } = await vi.importActual<typeof ParseMetadataImport>(
        "@/components/metadata-table/utils/parse-metadata-import",
      );
      mockParseClipboard.mockResolvedValue(parseClipboardText("QR code,Plot\nA1,101\nB2,102"));
      renderStep();
      goToEditView();
      fireEvent.click(getButton("uploadModal.metadata.pasteClipboard"));
      await screen.findByTestId("metadata-table");

      expect(screen.getAllByTestId("table-col-name").map((el) => el.textContent)).toEqual([
        "QR_code",
        "Plot",
      ]);

      fireEvent.change(screen.getByTestId("metadata-name"), { target: { value: "Plot map" } });
      // No identifier or match target is chosen, so validation fails client-side
      // and the column-name rules have run by the time the required errors show.
      fireEvent.click(getSaveButton());
      await screen.findByText("Identifier column is required");

      expect(document.body.textContent).not.toContain(
        "Column names can only contain letters, digits, and underscores",
      );
      expect(mockMutateAsync).not.toHaveBeenCalled();
    });
  });

  describe("save metadata", () => {
    const loadDataAndSave = async (
      options: {
        onClose?: () => void;
        mutateError?: Error | string;
        data?: typeof sampleData;
      } = {},
    ): Promise<{ onClose: () => void }> => {
      mockParseClipboard.mockResolvedValue(options.data ?? sampleData);
      if (options.mutateError) {
        mockMutateAsync.mockRejectedValue(options.mutateError);
      } else {
        mockMutateAsync.mockResolvedValue({});
      }

      const onClose = options.onClose ?? vi.fn();
      renderStep({ onClose });
      goToEditView();

      fireEvent.click(getButton("uploadModal.metadata.pasteClipboard"));
      await screen.findByTestId("metadata-table");

      // Fill in required metadata name
      const nameInput = screen.getByTestId("metadata-name");
      fireEvent.change(nameInput, { target: { value: "Test Metadata" } });

      fireEvent.click(screen.getByTestId("set-identifier"));
      fireEvent.click(screen.getByTestId("select-item-column:device_id"));

      return { onClose };
    };

    it("saves metadata with name and remapped columns", async () => {
      await loadDataAndSave();

      fireEvent.click(getSaveButton());

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledWith({
          id: "test-experiment",
          metadata: {
            name: "Test Metadata",
            columns: [
              { id: "PlotCode", name: "PlotCode", type: "number" },
              { id: "Name", name: "Name", type: "string" },
            ],
            rows: [
              { _id: "row_0", PlotCode: 1, Name: "Test" },
              { _id: "row_1", PlotCode: 2, Name: "Test2" },
            ],
            identifierColumnId: "PlotCode",
            experimentQuestionId: "column:device_id",
          },
        });
      });
    });

    it("shows why a sheet Postgres cannot keep is refused, and sends nothing", async () => {
      await loadDataAndSave({
        data: {
          ...sampleData,
          rows: [{ _id: "row_0", col_0: 1, col_1: "Te\u0000st" }],
        },
      });

      fireEvent.click(getSaveButton());

      expect(
        await screen.findByText(
          "A cell holds a character that cannot be saved, such as a hidden null character",
        ),
      ).toBeInTheDocument();
      expect(mockMutateAsync).not.toHaveBeenCalled();
    });

    it("shows why a sheet over 1 MB is refused, and sends nothing", async () => {
      await loadDataAndSave({
        data: {
          ...sampleData,
          rows: [{ _id: "row_0", col_0: 1, col_1: "x".repeat(1_000_000) }],
        },
      });

      fireEvent.click(getSaveButton());

      expect(await screen.findByText("Metadata cannot be larger than 1 MB")).toBeInTheDocument();
      expect(mockMutateAsync).not.toHaveBeenCalled();
    });

    it("refuses a sheet that passes 1 MB only as sent, with its column names in every row", async () => {
      await loadDataAndSave({
        data: {
          columns: [
            { id: "col_0", name: "PlotCode", type: "number" as const },
            { id: "col_1", name: "plot_identifier_for_irrigation_trial", type: "string" as const },
          ],
          rows: Array.from({ length: 10_000 }, (_, index) => ({
            _id: `row_${index}`,
            col_0: index,
            col_1: "x".repeat(40),
          })),
        },
      });

      fireEvent.click(getSaveButton());

      expect(await screen.findByText("Metadata cannot be larger than 1 MB")).toBeInTheDocument();
      expect(mockMutateAsync).not.toHaveBeenCalled();
    });

    it("sends a sheet under 1 MB as sent, though its editing keys take it past", async () => {
      await loadDataAndSave({
        data: {
          columns: [
            { id: "col_0", name: "a", type: "number" as const },
            { id: "col_1", name: "p", type: "string" as const },
          ],
          rows: Array.from({ length: 10_000 }, (_, index) => ({
            _id: `row_${index}`,
            col_0: index,
            col_1: "x".repeat(62),
          })),
        },
      });

      fireEvent.click(getSaveButton());

      await waitFor(() => expect(mockMutateAsync).toHaveBeenCalledTimes(1));
      expect(screen.queryByText("Metadata cannot be larger than 1 MB")).not.toBeInTheDocument();
    });

    it("names a pasted column called _id as reserved, whatever its cells hold", async () => {
      await loadDataAndSave({
        data: {
          columns: [
            { id: "col_0", name: "_id", type: "number" as const },
            { id: "col_1", name: "plot", type: "string" as const },
          ],
          rows: [{ _id: "row_0", col_0: 1, col_1: "P1" }],
        },
      });

      fireEvent.click(getSaveButton());

      expect(await screen.findByText(/"_id" is a reserved column name/)).toBeInTheDocument();
      expect(mockMutateAsync).not.toHaveBeenCalled();
    });

    it("shows error when save fails with Error", async () => {
      await loadDataAndSave({ mutateError: new Error("Server error") });

      fireEvent.click(getSaveButton());

      await waitFor(() => {
        expect(screen.getByText("Server error")).toBeInTheDocument();
      });
    });

    it("shows generic error when save fails with non-Error", async () => {
      await loadDataAndSave({ mutateError: "unknown" });

      fireEvent.click(getSaveButton());

      await waitFor(() => {
        expect(screen.getByText("Failed to save metadata")).toBeInTheDocument();
      });
    });
  });

  describe("experiment question options", () => {
    it("renders question options when flow data is available", async () => {
      mockFlowData = {
        graph: {
          nodes: [
            { id: "1", type: "question", name: "Plot Number" },
            { id: "2", type: "sensor", name: "Temperature" },
            { id: "3", type: "question", name: "Location ID" },
          ],
        },
      };

      mockParseClipboard.mockResolvedValue(sampleData);
      renderStep();
      goToEditView();

      fireEvent.click(getButton("uploadModal.metadata.pasteClipboard"));
      await screen.findByTestId("metadata-table");

      expect(screen.getByText("Plot Number")).toBeInTheDocument();
      expect(screen.getByText("Location ID")).toBeInTheDocument();
      expect(screen.queryByText("Temperature")).not.toBeInTheDocument();
      expect(
        screen.getByText("uploadModal.metadata.matchTargetQuestionsGroup"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("uploadModal.metadata.matchTargetMeasurementColumnsGroup"),
      ).toBeInTheDocument();
      expect(screen.getByText("device_id")).toBeInTheDocument();
    });

    it("leaves out questions whose labels share a column key", async () => {
      mockFlowData = {
        graph: {
          nodes: [
            { id: "1", type: "question", name: "Plot" },
            { id: "2", type: "question", name: "plot" },
            { id: "3", type: "question", name: "Location ID" },
          ],
        },
      };

      mockParseClipboard.mockResolvedValue(sampleData);
      renderStep();
      goToEditView();

      fireEvent.click(getButton("uploadModal.metadata.pasteClipboard"));
      await screen.findByTestId("metadata-table");

      expect(screen.getByText("Location ID")).toBeInTheDocument();
      expect(screen.queryByText("Plot")).not.toBeInTheDocument();
      expect(screen.queryByText("plot")).not.toBeInTheDocument();
    });

    it("offers measurement columns and enables the target select with zero questions", async () => {
      mockFlowData = { graph: { nodes: [] } };
      mockParseClipboard.mockResolvedValue(sampleData);
      renderStep();
      goToEditView();

      fireEvent.click(getButton("uploadModal.metadata.pasteClipboard"));
      await screen.findByTestId("metadata-table");

      expect(screen.getByTestId("select")).toHaveAttribute("data-disabled", "false");
      expect(screen.getByText("device_id")).toBeInTheDocument();
      expect(
        screen.getByText("uploadModal.metadata.matchTargetMeasurementColumnsGroup"),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("uploadModal.metadata.matchTargetQuestionsGroup"),
      ).not.toBeInTheDocument();
      expect(screen.getByText("uploadModal.metadata.matchTargetHint")).toBeInTheDocument();
      expect(
        screen.queryByText("uploadModal.metadata.experimentQuestionNoQuestions"),
      ).not.toBeInTheDocument();
    });
  });
});
