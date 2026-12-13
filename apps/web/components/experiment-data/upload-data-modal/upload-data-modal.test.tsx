import { useActivity } from "@/components/activity/activity-context";
import type { ActivityEntry } from "@/components/activity/activity-context";
import { createExperimentTable, createUpload } from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor, fireEvent, within } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { File as NodeFile } from "node:buffer";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type * as DialogModule from "@repo/ui/components/dialog";
import { toast } from "@repo/ui/hooks/use-toast";

import { UploadDataModal } from "./upload-data-modal";

vi.mock("@repo/ui/components/dialog", async (importOriginal) => {
  const actual = await importOriginal<typeof DialogModule>();
  return {
    ...actual,
    DialogBody: (props: React.ComponentProps<typeof actual.DialogBody>) => (
      <actual.DialogBody data-testid="dialog-body" {...props} />
    ),
  };
});

function mountEmptyHistory() {
  server.mount(contract.experiments.listUploads, { body: { uploads: [] } });
}

function setExperimentTables(tables: ReturnType<typeof createExperimentTable>[] = []) {
  server.mount(contract.experiments.getExperimentTables, { body: tables });
}

// `uploadData` is a native multipart endpoint with no oRPC contract entry, so
// mount it by its literal route and capture the FormData body directly.
function mountUploadCapture(status = 201, unblock?: Promise<unknown>) {
  const calls: { body: FormData }[] = [];
  const spy = {
    calls,
    get called() {
      return calls.length > 0;
    },
    get callCount() {
      return calls.length;
    },
  };

  server.use(
    http.post(`${API_URL}/api/v1/experiments/:id/data/uploads`, async ({ request }) => {
      // Node's Undici multipart parser builds entries with the global File
      // (jsdom's here) then brand-checks its own; parse with Node's File.
      const JsdomFile = globalThis.File;
      globalThis.File = NodeFile as unknown as typeof File;
      let body: FormData;
      try {
        body = await request.formData();
      } finally {
        globalThis.File = JsdomFile;
      }
      calls.push({ body });

      if (unblock) {
        await unblock;
      }

      if (status >= 400) {
        return HttpResponse.json({ message: "Error" }, { status });
      }

      return HttpResponse.json(
        {
          uploadId: postedUploadId(body),
          uploadTableId: "11111111-1111-1111-1111-111111111111",
          uploadTableName: "leaf_traits",
          files: [{ fileName: "data.csv", filePath: "/Volumes/x" }],
        },
        { status },
      );
    }),
  );

  return spy;
}

// The dialog hides everything outside it from the accessibility tree, so the ids are found by test id.
function ActivityEntryIds() {
  const { entries } = useActivity();

  const renderEntryId = (entry: ActivityEntry) => (
    <span key={entry.id} data-testid="activity-entry-id">
      {entry.id}
    </span>
  );

  return <>{entries.map(renderEntryId)}</>;
}

function postedUploadId(body: FormData): string {
  const uploadId = body.get("uploadId");
  if (typeof uploadId !== "string") {
    throw new Error("uploadId was not posted");
  }
  return uploadId;
}

// The list view is the default; the form lives behind the "New upload" dropdown.
async function enterCreateView(kind = "csv") {
  await userEvent.click(
    screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.newUpload" }),
  );
  await userEvent.click(
    await screen.findByRole("menuitem", {
      name: `experimentData.uploadDataModal.sourceKind.${kind}`,
    }),
  );
}

async function selectFiles(
  filenames: string[],
  options?: { relativePath?: (i: number) => string },
) {
  // The dropzone's file input is hidden and unlabeled; there's one per modal.
  const input = document.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) {
    throw new Error("file input not found");
  }
  const files = filenames.map((name, i) => {
    const f = new File(["content"], name, { type: "text/csv" });
    Object.defineProperty(f, "webkitRelativePath", {
      value: options?.relativePath?.(i) ?? "",
    });
    return f;
  });
  await userEvent.upload(input, files, { applyAccept: false });
}

describe("UploadDataModal", () => {
  it("renders title and description when open", () => {
    setExperimentTables();
    mountEmptyHistory();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    expect(screen.getByText("experimentData.uploadDataModal.title")).toBeInTheDocument();
    expect(screen.getByText("experimentData.uploadDataModal.description")).toBeInTheDocument();
  });

  it("returns to the list when reopened from the create form", async () => {
    setExperimentTables();
    mountEmptyHistory();
    const props = { experimentId: "exp-1", canManage: true, onOpenChange: vi.fn() };
    const { rerender } = render(<UploadDataModal {...props} open />);
    await enterCreateView("csv");
    rerender(<UploadDataModal {...props} open={false} />);
    rerender(<UploadDataModal {...props} open />);
    expect(screen.getByText("experimentData.uploadDataModal.description")).toBeInTheDocument();
  });

  it("keeps New upload outside the scrolling history so it stays in view", () => {
    setExperimentTables();
    mountEmptyHistory();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);
    const body = screen.getByTestId("dialog-body");

    expect(
      within(body).getByText("experimentData.uploadDataModal.history.title"),
    ).toBeInTheDocument();
    expect(body).not.toContainElement(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.newUpload" }),
    );
  });

  it("keeps Upload outside the scrolling form so it stays in view", async () => {
    setExperimentTables();
    mountEmptyHistory();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);
    await enterCreateView("csv");
    const body = screen.getByTestId("dialog-body");

    expect(
      await within(body).findByLabelText("experimentData.uploadDataModal.newTable.label"),
    ).toBeInTheDocument();
    expect(body).not.toContainElement(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.upload" }),
    );
  });

  it("opens the create form from the New upload dropdown", async () => {
    setExperimentTables();
    mountEmptyHistory();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");

    expect(
      await screen.findByLabelText("experimentData.uploadDataModal.newTable.label"),
    ).toBeInTheDocument();
  });

  it("posts a CSV upload with the dropdown-selected source kind", async () => {
    setExperimentTables();
    mountEmptyHistory();
    const spy = mountUploadCapture();

    render(
      <>
        <UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />
        <ActivityEntryIds />
      </>,
    );

    await enterCreateView("csv");
    await userEvent.type(
      screen.getByLabelText("experimentData.uploadDataModal.newTable.label"),
      "leaf_traits",
    );
    await selectFiles(["data.csv"]);
    await userEvent.click(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.upload" }),
    );

    await waitFor(() => {
      expect(spy.callCount).toBe(1);
    });
    const fd = spy.calls[0].body;
    expect(fd.get("sourceKind")).toBe("csv");
    expect(fd.get("targetKind")).toBe("new");
    expect(fd.get("targetName")).toBe("leaf_traits");
    expect(fd.getAll("files")).toHaveLength(1);

    const fieldNames = Array.from(fd.keys());
    expect(fieldNames.indexOf("uploadId")).toBeLessThan(fieldNames.indexOf("files"));
    expect(postedUploadId(fd)).toBe(screen.getByTestId("activity-entry-id").textContent);
  });

  it("keeps a received transfer in view until the history lists its upload", async () => {
    setExperimentTables();
    mountEmptyHistory();
    let receiveUpload: () => void = () => undefined;
    const isReceived = new Promise<void>((resolve) => {
      receiveUpload = resolve;
    });
    const uploadSpy = mountUploadCapture(201, isReceived);

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");
    await userEvent.type(
      screen.getByLabelText("experimentData.uploadDataModal.newTable.label"),
      "leaf_traits",
    );
    await selectFiles(["data.csv"]);

    let listUpload: () => void = () => undefined;
    const isListed = new Promise<void>((resolve) => {
      listUpload = resolve;
    });
    const listRecordedUpload = () => ({
      uploads: [
        createUpload({
          uploadId: postedUploadId(uploadSpy.calls[0].body),
          uploadTableName: "leaf_traits",
          status: "receiving",
        }),
      ],
    });
    server.mount(contract.experiments.listUploads, {
      body: listRecordedUpload,
      unblock: isListed,
    });

    await userEvent.click(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.upload" }),
    );
    expect(
      await screen.findByText("experimentData.uploadDataModal.transfer.statusUploading"),
    ).toBeInTheDocument();

    act(() => receiveUpload());
    await waitFor(() => {
      expect(toast).toHaveBeenLastCalledWith({
        description: "experimentData.uploadDataModal.transfer.received",
      });
    });
    // Flushes any status change, so the row below is not merely a render behind.
    await act(() => Promise.resolve());
    expect(
      screen.getByText("experimentData.uploadDataModal.transfer.statusUploading"),
    ).toBeInTheDocument();

    act(() => listUpload());

    expect(
      await screen.findByText("experimentData.uploadDataModal.status.receiving"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("experimentData.uploadDataModal.transfer.statusUploading"),
    ).not.toBeInTheDocument();
  });

  it("flags a file that doesn't match the selected format on selection (before Upload)", async () => {
    setExperimentTables();
    mountEmptyHistory();
    const spy = mountUploadCapture();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");
    // A .tsv file when CSV was chosen: error must surface without clicking Upload.
    await selectFiles(["data.tsv"]);

    await waitFor(() => {
      expect(screen.getByText(/validation\.wrongFormat/)).toBeInTheDocument();
    });
    expect(spy.called).toBe(false);
  });

  it("clears the file error when the selection is emptied", async () => {
    setExperimentTables();
    mountEmptyHistory();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");
    await selectFiles(["data.tsv"]);
    await waitFor(() => {
      expect(screen.getByText(/validation\.wrongFormat/)).toBeInTheDocument();
    });

    // Emptying the picker clears the error.
    const input = document.querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) {
      throw new Error("file input not found");
    }
    fireEvent.change(input, { target: { files: [] } });

    await waitFor(() => {
      expect(screen.queryByText(/validation\.wrongFormat/)).not.toBeInTheDocument();
    });
  });

  it("defaults targetKind to 'existing' when an upload table already exists", async () => {
    setExperimentTables([
      createExperimentTable({
        identifier: "leaf_traits",
        tableType: "upload",
        displayName: "Leaf Traits",
        totalRows: 7,
      }),
    ]);
    mountEmptyHistory();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");

    await waitFor(() => {
      expect(
        screen.getByText("experimentData.uploadDataModal.existingTable.label"),
      ).toBeInTheDocument();
    });
  });

  it("does not offer a new table to a caller without manage access", async () => {
    setExperimentTables([
      createExperimentTable({
        identifier: "leaf_traits",
        tableType: "upload",
        displayName: "Leaf Traits",
        totalRows: 7,
      }),
    ]);
    mountEmptyHistory();

    render(<UploadDataModal experimentId="exp-1" canManage={false} open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");

    expect(
      screen.queryByLabelText("experimentData.uploadDataModal.targetKind.new"),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByText("experimentData.uploadDataModal.existingTable.label"),
    ).toBeInTheDocument();
  });

  it("offers a new table to a caller with manage access", async () => {
    setExperimentTables();
    mountEmptyHistory();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");

    expect(
      await screen.findByLabelText("experimentData.uploadDataModal.targetKind.new"),
    ).toBeInTheDocument();
  });

  it("disables upload when a caller without manage access has no existing table", async () => {
    setExperimentTables();
    mountEmptyHistory();

    render(<UploadDataModal experimentId="exp-1" canManage={false} open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");

    expect(
      await screen.findByText("experimentData.uploadDataModal.existingTable.noneAvailable"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.upload" }),
    ).toBeDisabled();
  });

  it("shows a validation error when appending with no table selected", async () => {
    setExperimentTables([
      createExperimentTable({
        identifier: "leaf_traits",
        tableType: "upload",
        displayName: "Leaf Traits",
        totalRows: 7,
      }),
    ]);
    mountEmptyHistory();
    const spy = mountUploadCapture();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");
    // Defaults to "append to existing" with no table picked; Upload must surface an error.
    await waitFor(() => {
      expect(
        screen.getByText("experimentData.uploadDataModal.existingTable.label"),
      ).toBeInTheDocument();
    });
    await userEvent.click(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.upload" }),
    );

    await waitFor(() => {
      expect(screen.getByText("Select a table to append to")).toBeInTheDocument();
    });
    expect(spy.called).toBe(false);
  });

  it("uses the same target form and a folder dropzone for ambyte uploads", async () => {
    setExperimentTables();
    mountEmptyHistory();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("ambyte");

    // Ambyte is just another format now: same create-new + name target form...
    expect(
      await screen.findByLabelText("experimentData.uploadDataModal.newTable.label"),
    ).toBeInTheDocument();
    // ...but it keeps the folder dropzone.
    expect(
      screen.getByText("experimentData.uploadDataModal.files.dropzone.ambytePlaceholder"),
    ).toBeInTheDocument();
  });

  it("blocks submit and surfaces the noFiles validation when no files are picked", async () => {
    setExperimentTables();
    mountEmptyHistory();
    const spy = mountUploadCapture();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");
    await userEvent.type(
      screen.getByLabelText("experimentData.uploadDataModal.newTable.label"),
      "leaf_traits",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.upload" }),
    );

    await waitFor(() => {
      expect(screen.getByText(/validation\.noFiles/)).toBeInTheDocument();
    });
    expect(spy.called).toBe(false);
  });

  it("rejects files whose extension isn't on the supported list", async () => {
    setExperimentTables();
    mountEmptyHistory();
    const spy = mountUploadCapture();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");
    await userEvent.type(
      screen.getByLabelText("experimentData.uploadDataModal.newTable.label"),
      "leaf_traits",
    );
    await selectFiles(["payload.bin"]);
    await userEvent.click(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.upload" }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(/uploadDataModal\.validation\.unsupportedFormat/),
      ).toBeInTheDocument();
    });
    expect(spy.called).toBe(false);
  });

  it("refuses a new table name the experiment already uses, before uploading", async () => {
    setExperimentTables([
      createExperimentTable({
        identifier: "leaf_traits",
        tableType: "upload",
        displayName: "leaf_traits",
        totalRows: 7,
      }),
    ]);
    mountEmptyHistory();
    const spy = mountUploadCapture();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");
    await userEvent.click(
      await screen.findByLabelText("experimentData.uploadDataModal.targetKind.new"),
    );
    await userEvent.type(
      screen.getByLabelText("experimentData.uploadDataModal.newTable.label"),
      "leaf_traits",
    );
    await selectFiles(["data.csv"]);
    await userEvent.click(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.upload" }),
    );

    expect(
      await screen.findByText("experimentData.uploadDataModal.validation.nameTaken"),
    ).toBeInTheDocument();
    expect(spy.called).toBe(false);
  });

  it("returns to the list at once and shows a failed upload there", async () => {
    setExperimentTables();
    mountEmptyHistory();
    mountUploadCapture(500);

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");
    await userEvent.type(
      screen.getByLabelText("experimentData.uploadDataModal.newTable.label"),
      "leaf_traits",
    );
    await selectFiles(["data.csv"]);
    await userEvent.click(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.upload" }),
    );

    expect(screen.getByText("experimentData.uploadDataModal.history.title")).toBeInTheDocument();
    await waitFor(() => {
      expect(
        screen.getByText("experimentData.uploadDataModal.transfer.statusFailed"),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("leaf_traits")).toBeInTheDocument();
    expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ variant: "destructive" }));
  });

  it("returns to the list view via Back without uploading", async () => {
    setExperimentTables();
    mountEmptyHistory();
    const spy = mountUploadCapture();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={vi.fn()} />);

    await enterCreateView("csv");
    await userEvent.click(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.back" }),
    );

    expect(
      screen.getByRole("button", { name: "experimentData.uploadDataModal.actions.newUpload" }),
    ).toBeInTheDocument();
    expect(spy.called).toBe(false);
  });

  it("invokes onOpenChange when the close button is clicked", async () => {
    setExperimentTables();
    mountEmptyHistory();
    const onOpenChange = vi.fn();

    render(<UploadDataModal experimentId="exp-1" canManage open onOpenChange={onOpenChange} />);

    await userEvent.click(screen.getByRole("button", { name: "common.close" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
