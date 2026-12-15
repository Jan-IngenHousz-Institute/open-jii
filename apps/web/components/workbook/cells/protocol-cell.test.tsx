import {
  __resetProtocolCodeRegistry,
  getLiveProtocolCode,
  WorkbookScope,
  flushProtocols,
} from "@/lib/protocol-code-registry";
import { createProtocol, createProtocolDetail, readOnlyCapabilities } from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";

import { contract } from "@repo/api/contract";
import type { ProtocolCell } from "@repo/api/domains/workbook/workbook-cells.schema";

import { WorkbookEntitySavedProvider } from "../workbook-entity-saved-context";
import { ProtocolCellComponent } from "./protocol-cell";

vi.mock("../workbook-code-editor", () => ({
  WorkbookCodeEditor: ({
    value,
    onChange,
    readOnly,
  }: {
    value: string;
    onChange?: (v: string) => void;
    readOnly?: boolean;
  }) => (
    <div data-testid="code-editor-wrapper" data-readonly={String(!!readOnly)}>
      <pre data-testid="code-editor">{value}</pre>
      {onChange && (
        <>
          <button
            data-testid="simulate-change"
            onClick={() => onChange('[{"measurement":"new","duration":10}]')}
          >
            change
          </button>
          <button
            data-testid="simulate-duplicate"
            onClick={() => onChange('[{"label":"A","label":"Fixed"}]')}
          >
            Duplicate
          </button>
          <button data-testid="simulate-repair" onClick={() => onChange('[{"label":"Fixed"}]')}>
            Repair
          </button>
          <button data-testid="simulate-invalid" onClick={() => onChange("not json")}>
            invalid
          </button>
          <button data-testid="simulate-object" onClick={() => onChange('{"x":1}')}>
            object
          </button>
          <button
            data-testid="simulate-string-document"
            onClick={() => onChange('"just a string"')}
          >
            string document
          </button>
          <button data-testid="simulate-same" onClick={() => onChange(value)}>
            same
          </button>
        </>
      )}
    </div>
  ),
}));

function makeProtocolCell(overrides: Partial<ProtocolCell> = {}): ProtocolCell {
  return {
    id: "proto-1",
    type: "protocol",
    payload: { protocolId: "p1", version: 1, name: "Light Sensor" },
    isCollapsed: false,
    ...overrides,
  };
}

const protocol = createProtocolDetail({
  id: "p1",
  name: "Light Sensor",
  code: [{ measurement: "light", duration: 5 }],
  family: "multispeq",
});

describe("ProtocolCellComponent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useFeatureFlagEnabled).mockReturnValue(true);
    __resetProtocolCodeRegistry();
    server.mount(contract.protocols.getProtocol, { body: protocol });
  });

  // Guarantee fake timers never leak into a later test if an assertion throws
  // before a test's own vi.useRealTimers() runs.
  afterEach(() => {
    vi.useRealTimers();
  });

  it("toggles strict checks across linked cells while basic MultispeQ checks stay active", async () => {
    const user = userEvent.setup();
    render(
      <WorkbookScope.Provider value="book">
        {["a", "b"].map((id) => (
          <ProtocolCellComponent
            key={id}
            cell={makeProtocolCell({ id })}
            onUpdate={vi.fn()}
            onDelete={vi.fn()}
            onRun={vi.fn()}
          />
        ))}
      </WorkbookScope.Provider>,
    );
    const toggles = await screen.findAllByRole("checkbox", { name: "iot.preview.strict" });
    await user.click(toggles[0]);
    expect(toggles[1]).toBeChecked();
    expect(getLiveProtocolCode("book/p1")).toBeNull();
    await user.click(toggles[1]);
    expect(toggles[0]).not.toBeChecked();
    expect(getLiveProtocolCode("book/p1")).toEqual(protocol.code);
    await user.click(screen.getAllByTestId("simulate-duplicate")[0]);
    for (const run of screen.getAllByRole("button", { name: "Run Light Sensor" }))
      expect(run).toBeDisabled();
  });

  it("shows repeat timing in the cell and clears it as soon as the draft breaks", async () => {
    const user = userEvent.setup();
    const block = {
      label: "Probe",
      pulses: [10],
      pulse_distance: ["@s0"],
      pulsed_lights: [[3]],
      protocols_delay: 250,
    };
    const code = [{ set_repeats: 4, v_arrays: [[1000, 2000]], _protocol_set_: [block] }];
    server.mount(contract.protocols.getProtocol, { body: { ...protocol, code } });
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );
    const third = await screen.findByRole("button", { name: /Probe.*530.*540 ms/ });
    await user.click(third);
    expect(third).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("/0/v_arrays/0/0")).toBeVisible();
    await user.click(screen.getByTestId("simulate-invalid"));
    expect(third).not.toBeInTheDocument();
  });

  it("shares broken edits across cells, prevents publication, and restores them on remount", async () => {
    const user = userEvent.setup();
    const view = (id: string) => (
      <WorkbookScope.Provider value="book">
        <ProtocolCellComponent
          cell={makeProtocolCell({ id })}
          onRun={vi.fn()}
          onUpdate={vi.fn()}
          onDelete={vi.fn()}
        />
      </WorkbookScope.Provider>
    );
    const first = render(view("a"));
    const second = render(view("b"));
    await waitFor(() => expect(screen.getAllByTestId("simulate-invalid")).toHaveLength(2));
    await user.click(screen.getAllByTestId("simulate-invalid")[0]);
    expect(screen.getAllByText("not json")).toHaveLength(2);
    for (const button of screen.getAllByRole("button", { name: "Run Light Sensor" }))
      expect(button).toBeDisabled();
    expect(getLiveProtocolCode("book/p1")).toBeNull();
    await expect(flushProtocols("book")).rejects.toThrow();
    await expect(flushProtocols("other")).resolves.toBeUndefined();
    first.unmount();
    second.unmount();
    await expect(flushProtocols("book")).rejects.toThrow();
    render(view("c"));
    expect(await screen.findByText("not json")).toBeInTheDocument();
  });
  it("shows the protocol name and its code once loaded", async () => {
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    expect(screen.getByText("Light Sensor")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId("code-editor")).toBeInTheDocument();
    });
    expect(screen.getByTestId("code-editor").textContent).toContain('"measurement"');
    expect(screen.getByTestId("code-editor").textContent).toContain('"light"');
  });

  it("renders the pinned snapshot code instead of the live protocol row", async () => {
    // beforeEach mounts the live protocol (code: "light"); with a snapshot present
    // the live fetch is disabled and the pinned snapshot must win.
    render(
      <ProtocolCellComponent
        cell={makeProtocolCell()}
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
        snapshot={{ code: [{ measurement: "pinned", duration: 9 }], family: "multispeq" }}
        readOnly
      />,
    );

    await waitFor(() => expect(screen.getByTestId("code-editor")).toBeInTheDocument());
    expect(screen.getByTestId("code-editor").textContent).toContain('"pinned"');
    expect(screen.getByTestId("code-editor").textContent).not.toContain('"light"');
  });

  it("shows an external link to view the full protocol", () => {
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );
    const link = screen.getByRole("link", { name: /open protocol in new tab/i });
    expect(link).toHaveAttribute("href", "/platform/protocols/p1");
  });

  it("lets the user copy the protocol code", async () => {
    document.execCommand = vi.fn();
    const user = userEvent.setup();
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByTestId("code-editor")).toBeInTheDocument());

    const copyButton = screen
      .getAllByRole("button")
      .find(
        (btn) =>
          btn.querySelector("svg")?.classList.contains("lucide-copy") ??
          btn.querySelector("[class*='copy']") !== null,
      );
    if (copyButton) {
      await user.click(copyButton);
    }
  });

  it("renders an empty array as an editable editor for newly-created protocols", async () => {
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [] }),
    });

    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByTestId("code-editor")).toBeInTheDocument());
    expect(screen.getByTestId("code-editor").textContent).toBe("[]");
    expect(screen.queryByText("Could not load protocol code")).not.toBeInTheDocument();
  });

  it("shows the sensor family badge", async () => {
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByText("MultispeQ")).toBeInTheDocument();
    });
  });

  it("renders the editor read-only without update capability on the protocol", async () => {
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({
        id: "p1",
        code: [{ measurement: "light" }],
        createdBy: "someone",
        capabilities: readOnlyCapabilities,
      }),
    });
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code-editor-wrapper")).toHaveAttribute("data-readonly", "true");
    });
    expect(screen.queryByTestId("simulate-change")).not.toBeInTheDocument();
  });

  it("renders the editor as editable with update capability on the protocol", async () => {
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
    });
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code-editor-wrapper")).toHaveAttribute("data-readonly", "false");
    });
    expect(screen.getByTestId("simulate-change")).toBeInTheDocument();
  });

  it("debounces and persists protocol code edits when a user with update capability types valid JSON", async () => {
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
    });
    const updateSpy = server.mount(contract.protocols.updateProtocol, {
      body: createProtocol({ id: "p1" }),
    });

    const user = userEvent.setup();
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByTestId("simulate-change")).toBeInTheDocument());
    await user.click(screen.getByTestId("simulate-change"));

    await waitFor(() => expect(updateSpy.called).toBe(true), { timeout: 3000 });
    expect(updateSpy.body).toEqual({ code: [{ measurement: "new", duration: 10 }] });
  });

  it("saves a duplicate-key repair once after debounce and reloads the repaired code", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const saved = { ...protocol, code: [{ label: "Fixed" }] };
    server.mount(contract.protocols.getProtocol, { body: { ...protocol, code: [{ label: "A" }] } });
    const update = server.mount(contract.protocols.updateProtocol, { body: saved });
    const cell = (
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />
    );
    const first = render(cell);
    await user.click(await screen.findByTestId("simulate-duplicate"));
    await act(() => vi.advanceTimersByTimeAsync(1200));
    expect(update.called).toBe(false);
    expect(getLiveProtocolCode("p1")).toBeNull();
    await user.click(screen.getByTestId("simulate-repair"));
    expect(update.called).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(1200));
    await waitFor(() => expect(update.body).toEqual({ code: saved.code }));
    first.unmount();
    __resetProtocolCodeRegistry();
    server.mount(contract.protocols.getProtocol, { body: saved });
    render(cell);
    expect(await screen.findByTestId("code-editor")).toHaveTextContent("Fixed");
    await act(() => vi.advanceTimersByTimeAsync(1200));
    expect(update.callCount).toBe(1);
  });

  it("notifies the host after a successful save so the experiment can re-pin", async () => {
    // Protocol/macro code saves bypass the workbook cells autosave, so they must
    // signal via WorkbookEntitySavedProvider for the design page to auto-upgrade.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
    });
    server.mount(contract.protocols.updateProtocol, { body: createProtocol({ id: "p1" }) });
    const onEntitySaved = vi.fn();

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <WorkbookEntitySavedProvider onEntitySaved={onEntitySaved}>
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />
      </WorkbookEntitySavedProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("simulate-change")).toBeInTheDocument());
    await user.click(screen.getByTestId("simulate-change"));

    await vi.advanceTimersByTimeAsync(1100);
    await waitFor(() => expect(onEntitySaved).toHaveBeenCalled());
    vi.useRealTimers();
  });

  it("does not persist when a user with update capability types unparseable JSON", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
    });
    const updateSpy = server.mount(contract.protocols.updateProtocol, {
      body: createProtocol({ id: "p1" }),
    });

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByTestId("simulate-invalid")).toBeInTheDocument());
    await user.click(screen.getByTestId("simulate-invalid"));
    await vi.advanceTimersByTimeAsync(1500);

    expect(updateSpy.called).toBe(false);
    vi.useRealTimers();
  });

  it("persists a non-array JSON object document", async () => {
    // The save contract accepts any non-string JSON document (OJD-1711);
    // only execution still requires an array.
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
    });
    const updateSpy = server.mount(contract.protocols.updateProtocol, {
      body: createProtocol({ id: "p1" }),
    });

    const user = userEvent.setup();
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByTestId("simulate-object")).toBeInTheDocument());
    await user.click(screen.getByTestId("simulate-object"));

    await waitFor(() => expect(updateSpy.called).toBe(true), { timeout: 3000 });
    expect(updateSpy.body).toEqual({ code: { x: 1 } });
  });

  it("persists a string document", async () => {
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
    });
    const updateSpy = server.mount(contract.protocols.updateProtocol, {
      body: createProtocol({ id: "p1" }),
    });

    const user = userEvent.setup();
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByTestId("simulate-string-document")).toBeInTheDocument());
    await user.click(screen.getByTestId("simulate-string-document"));

    await waitFor(() => expect(updateSpy.called).toBe(true), { timeout: 3000 });
    expect(updateSpy.body).toEqual({ code: "just a string" });
  });

  it("skips persistence when the new code matches the saved snapshot", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
    });
    const updateSpy = server.mount(contract.protocols.updateProtocol, {
      body: createProtocol({ id: "p1" }),
    });

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByTestId("simulate-same")).toBeInTheDocument());
    await user.click(screen.getByTestId("simulate-same"));
    await vi.advanceTimersByTimeAsync(1500);

    expect(updateSpy.called).toBe(false);
    vi.useRealTimers();
  });

  it("reflows the code without persisting when the format is toggled", async () => {
    // Layout is not content: autosave keys off the parsed protocol, so switching
    // between compact and expanded must not write to the server.
    localStorage.clear();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light", duration: 5 }] }),
    });
    const updateSpy = server.mount(contract.protocols.updateProtocol, {
      body: createProtocol({ id: "p1" }),
    });

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByTestId("json-format-toggle")).toBeEnabled());
    const before = screen.getByTestId("code-editor").textContent;

    await user.click(screen.getByTestId("json-format-toggle"));
    await vi.advanceTimersByTimeAsync(1500);

    const after = screen.getByTestId("code-editor").textContent;
    expect(after).not.toBe(before);
    expect(JSON.parse(after)).toEqual(JSON.parse(before));
    expect(updateSpy.called).toBe(false);
    vi.useRealTimers();
  });

  it("reflows an already-seeded cell when the preference changes elsewhere", async () => {
    // localCode shadows the server copy once seeded, so without this the header
    // icon would flip while the document kept the old layout.
    localStorage.clear();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light", duration: 5 }] }),
    });
    const updateSpy = server.mount(contract.protocols.updateProtocol, {
      body: createProtocol({ id: "p1" }),
    });

    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByTestId("json-format-toggle")).toBeEnabled());
    const before = screen.getByTestId("code-editor").textContent;

    // Another mounted instance (or another tab) switches the preference.
    act(() => {
      localStorage.setItem("openjii.json-format-style", "expanded");
      window.dispatchEvent(new CustomEvent("openjii:json-format-style", { detail: "expanded" }));
    });
    await vi.advanceTimersByTimeAsync(1500);

    const after = screen.getByTestId("code-editor").textContent;
    expect(after).not.toBe(before);
    expect(JSON.parse(after)).toEqual(JSON.parse(before));
    expect(updateSpy.called).toBe(false);
    vi.useRealTimers();
  });

  it("still persists a real edit made after the format was toggled", async () => {
    localStorage.clear();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light", duration: 5 }] }),
    });
    const updateSpy = server.mount(contract.protocols.updateProtocol, {
      body: createProtocol({ id: "p1" }),
    });

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByTestId("json-format-toggle")).toBeEnabled());
    await user.click(screen.getByTestId("json-format-toggle"));
    await vi.advanceTimersByTimeAsync(1500);
    expect(updateSpy.called).toBe(false);

    await user.click(screen.getByTestId("simulate-change"));
    await vi.advanceTimersByTimeAsync(1500);

    await waitFor(() => expect(updateSpy.called).toBe(true));
    vi.useRealTimers();
  });

  it("exposes the latest edited code to the run flow immediately, before the debounce", async () => {
    // The run flow reads the live editor code rather than re-fetching from the
    // server, so an edit is runnable straight away (no waiting out the 1000ms
    // autosave debounce), and never a stale saved version.
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
    });
    const user = userEvent.setup();
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByTestId("simulate-change")).toBeInTheDocument());
    await user.click(screen.getByTestId("simulate-change"));

    // No timers advanced: the debounced save has not fired, yet the run flow can
    // already read the freshly edited code from the editor.
    expect(getLiveProtocolCode("p1")).toEqual([{ measurement: "new", duration: 10 }]);
  });

  it("forwards CellWrapper collapse toggles through onUpdate", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={onUpdate} onDelete={vi.fn()} />,
    );

    await waitFor(() => expect(screen.getByText("Light Sensor")).toBeInTheDocument());
    // CellWrapper's collapse button has no accessible name; identify it by aria-expanded.
    const collapseButton = screen.getByRole("button", { expanded: true });
    await user.click(collapseButton);

    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ isCollapsed: true }));
  });

  it("forces the editor read-only regardless of ownership when readOnly prop is set", async () => {
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
    });
    render(
      <ProtocolCellComponent
        cell={makeProtocolCell()}
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
        readOnly
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("code-editor-wrapper")).toHaveAttribute("data-readonly", "true");
    });
  });

  // The cell reuses the shared `useAutosave` + `AutosaveIndicator` so its save
  // status reads identically to the standalone protocol/macro editors. The
  // compact indicator exposes its label as the `role="status"` aria-label, and
  // i18n resolves to the raw key in tests (e.g. "autosave.saved").
  describe("save status indicator", () => {
    function mountOwnedProtocol() {
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
      });
    }

    it("shows the saved state for the owner once the protocol loads", async () => {
      mountOwnedProtocol();
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
      );

      // The indicator can render a tick after the editor mounts, so assert it
      // eventually rather than synchronously.
      await waitFor(() =>
        expect(screen.getByRole("status")).toHaveAttribute("aria-label", "autosave.saved"),
      );
    });

    it("shows the saving state immediately after a valid edit, before the debounce", async () => {
      mountOwnedProtocol();
      const user = userEvent.setup();
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
      );

      await waitFor(() => expect(screen.getByTestId("simulate-change")).toBeInTheDocument());
      await user.click(screen.getByTestId("simulate-change"));

      await waitFor(() =>
        expect(screen.getByRole("status")).toHaveAttribute("aria-label", "autosave.saving"),
      );
    });

    it("returns to the saved state once the debounced save persists", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      mountOwnedProtocol();
      const updateSpy = server.mount(contract.protocols.updateProtocol, {
        body: createProtocol({ id: "p1" }),
      });

      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
      );

      await waitFor(() => expect(screen.getByTestId("simulate-change")).toBeInTheDocument());
      await user.click(screen.getByTestId("simulate-change"));

      await waitFor(() =>
        expect(screen.getByRole("status")).toHaveAttribute("aria-label", "autosave.saving"),
      );
      await vi.advanceTimersByTimeAsync(1100);
      await waitFor(() => expect(updateSpy.called).toBe(true));
      await waitFor(() =>
        expect(screen.getByRole("status")).toHaveAttribute("aria-label", "autosave.saved"),
      );
      vi.useRealTimers();
    });

    it("shows the failed state when persistence errors", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      mountOwnedProtocol();
      server.mount(contract.protocols.updateProtocol, { status: 500, body: undefined });

      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
      );

      await waitFor(() => expect(screen.getByTestId("simulate-change")).toBeInTheDocument());
      await user.click(screen.getByTestId("simulate-change"));

      await vi.advanceTimersByTimeAsync(1100);
      await waitFor(() =>
        expect(screen.getByRole("status")).toHaveAttribute("aria-label", "autosave.failed"),
      );
      vi.useRealTimers();
    });

    it("does not show a save status for non-owners", async () => {
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({
          id: "p1",
          code: [{ measurement: "light" }],
          createdBy: "someone",
          capabilities: readOnlyCapabilities,
        }),
      });
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
      );

      await waitFor(() =>
        expect(screen.getByTestId("code-editor-wrapper")).toHaveAttribute("data-readonly", "true"),
      );
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("stays read-only for a non-owner even when the parent passes readOnly={false}", async () => {
      // A workbook owner editing their workbook passes readOnly={false} down to
      // every cell; a protocol they did not create must still be non-editable.
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({
          id: "p1",
          code: [{ measurement: "light" }],
          createdBy: "someone",
          capabilities: readOnlyCapabilities,
        }),
      });
      render(
        <ProtocolCellComponent
          cell={makeProtocolCell()}
          onUpdate={vi.fn()}
          onDelete={vi.fn()}
          readOnly={false}
        />,
      );

      await waitFor(() =>
        expect(screen.getByTestId("code-editor-wrapper")).toHaveAttribute("data-readonly", "true"),
      );
    });

    it("isolates a proposed repair from siblings, execution and publishing until forked", async () => {
      vi.mocked(useFeatureFlagEnabled).mockReturnValue(false);
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({
          id: "p1",
          family: "multispeq",
          code: [{ misspelling: 1 }],
          capabilities: readOnlyCapabilities,
        }),
      });
      const create = server.mount(contract.protocols.createProtocol, {
        status: 201,
        body: createProtocol({ id: "copy", forkedFrom: "p1" }),
      });
      const update = server.mount(contract.protocols.updateProtocol, { body: protocol });
      const user = userEvent.setup();
      const onUpdate = vi.fn();
      render(
        <WorkbookScope.Provider value="book">
          {["a", "b"].map((id) => (
            <ProtocolCellComponent
              key={id}
              cell={makeProtocolCell({ id })}
              onRun={vi.fn()}
              onUpdate={onUpdate}
              onDelete={vi.fn()}
            />
          ))}
        </WorkbookScope.Provider>,
      );
      const forks = await screen.findAllByRole("button", { name: "cells.fork" });
      await user.click(forks[1]);
      expect(forks[1]).toBeDisabled();
      await user.click(screen.getByTestId("simulate-repair"));
      expect(forks[1]).toBeEnabled();
      expect(screen.getAllByTestId("code-editor")[0]).toHaveTextContent("misspelling");
      expect(screen.getAllByTestId("code-editor")[1]).toHaveTextContent("Fixed");
      expect(screen.getAllByRole("button", { name: "Run Light Sensor" })[1]).toBeDisabled();
      expect(getLiveProtocolCode("book/p1")).toBeNull();
      await expect(flushProtocols("book")).resolves.toBeUndefined();
      await user.click(screen.getByRole("button", { name: "cells.cancelRepair" }));
      expect(screen.getAllByTestId("code-editor")[1]).toHaveTextContent("misspelling");
      expect(create.called).toBe(false);
      await user.click(forks[1]);
      await user.click(screen.getByTestId("simulate-repair"));
      await user.click(forks[1]);
      await waitFor(() => expect(onUpdate).toHaveBeenCalledOnce());
      expect(create.body).toMatchObject({ code: [{ label: "Fixed" }], forkedFrom: "p1" });
      expect(update.called).toBe(false);
      expect(getLiveProtocolCode("book/p1")).toBeNull();
    });
    it("forks a protocol the viewer cannot edit and points the cell at the editable copy", async () => {
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({
          id: "p1",
          name: "Alice Proto",
          code: [{ measurement: "light" }],
          createdBy: "someone",
          capabilities: readOnlyCapabilities,
        }),
      });
      const createSpy = server.mount(contract.protocols.createProtocol, {
        status: 201,
        body: createProtocol({ id: "p1-fork", createdBy: "viewer", forkedFrom: "p1" }),
      });
      const onUpdate = vi.fn();

      const user = userEvent.setup();
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={onUpdate} onDelete={vi.fn()} />,
      );

      const forkButton = await screen.findByRole("button", { name: /cells\.fork/ });
      await user.click(forkButton);

      await waitFor(() => expect(createSpy.called).toBe(true));
      expect(createSpy.body).toMatchObject({ forkedFrom: "p1" });
      await waitFor(() => expect(onUpdate).toHaveBeenCalled());
      const forkedCell = onUpdate.mock.calls.at(-1)?.[0] as ProtocolCell | undefined;
      expect(forkedCell?.payload.protocolId).toBe("p1-fork");
    });

    it("leaves the cell unchanged when forking a protocol the viewer cannot edit fails", async () => {
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({
          id: "p1",
          code: [{ measurement: "light" }],
          createdBy: "someone",
          capabilities: readOnlyCapabilities,
        }),
      });
      const createSpy = server.mount(contract.protocols.createProtocol, {
        status: 500,
        body: undefined,
      });
      const onUpdate = vi.fn();

      const user = userEvent.setup();
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={onUpdate} onDelete={vi.fn()} />,
      );

      const forkButton = await screen.findByRole("button", { name: /cells\.fork/ });
      await user.click(forkButton);

      await waitFor(() => expect(createSpy.called).toBe(true));
      expect(onUpdate).not.toHaveBeenCalled();
    });
  });

  it("renders a link to the original when the protocol is itself a fork", async () => {
    server.mount(contract.protocols.getProtocol, {
      body: createProtocolDetail({ id: "p1", forkedFrom: "p-src" }),
    });

    render(
      <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
    );

    const link = await screen.findByRole("link", { name: "cells.forkedFrom" });
    expect(link).toHaveAttribute("href", "/platform/protocols/p-src");
  });

  describe("inline rename", () => {
    it("renames the protocol and repoints the cell label with update capability", async () => {
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({
          id: "p1",
          name: "Light Sensor",
          code: [{ measurement: "light" }],
        }),
      });
      const updateSpy = server.mount(contract.protocols.updateProtocol, {
        body: createProtocol({ id: "p1", name: "Fluorescence" }),
      });
      const onUpdate = vi.fn();

      const user = userEvent.setup();
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={onUpdate} onDelete={vi.fn()} />,
      );

      await user.click(await screen.findByLabelText("cells.rename"));
      const input = screen.getByLabelText("cells.rename");
      await user.clear(input);
      await user.type(input, "Fluorescence");
      await user.click(screen.getByLabelText("cells.renameSave"));

      await waitFor(() => expect(updateSpy.called).toBe(true));
      expect(updateSpy.body).toEqual({ name: "Fluorescence" });
      await waitFor(() => expect(onUpdate).toHaveBeenCalled());
      const updated = onUpdate.mock.lastCall?.[0] as ProtocolCell;
      expect(updated.payload.name).toBe("Fluorescence");
    });

    it("merges a concurrent cell change into the resolved rename", async () => {
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({
          id: "p1",
          name: "Light Sensor",
          code: [{ measurement: "light" }],
        }),
      });
      let releaseSave: () => void = () => undefined;
      const saveGate = new Promise<void>((resolve) => {
        releaseSave = resolve;
      });
      const updateSpy = server.mount(contract.protocols.updateProtocol, {
        body: createProtocol({ id: "p1", name: "Fluorescence" }),
        unblock: saveGate,
      });
      const onUpdate = vi.fn();

      const user = userEvent.setup();
      const { rerender } = render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={onUpdate} onDelete={vi.fn()} />,
      );

      await user.click(await screen.findByLabelText("cells.rename"));
      const input = screen.getByLabelText("cells.rename");
      await user.clear(input);
      await user.type(input, "Fluorescence");
      await user.click(screen.getByLabelText("cells.renameSave"));
      await waitFor(() => expect(updateSpy.called).toBe(true));

      // A collapse toggle lands while the rename save is still in flight.
      rerender(
        <ProtocolCellComponent
          cell={makeProtocolCell({ isCollapsed: true })}
          onUpdate={onUpdate}
          onDelete={vi.fn()}
        />,
      );
      releaseSave();

      await waitFor(() => expect(onUpdate).toHaveBeenCalled());
      const updated = onUpdate.mock.lastCall?.[0] as ProtocolCell;
      // The rename must preserve the concurrent collapse, not revert it.
      expect(updated.isCollapsed).toBe(true);
      expect(updated.payload.name).toBe("Fluorescence");
    });

    it("does not offer rename to non-owners", async () => {
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({
          id: "p1",
          code: [{ measurement: "light" }],
          createdBy: "someone",
          capabilities: readOnlyCapabilities,
        }),
      });
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={vi.fn()} onDelete={vi.fn()} />,
      );

      await waitFor(() =>
        expect(screen.getByTestId("code-editor-wrapper")).toHaveAttribute("data-readonly", "true"),
      );
      expect(screen.queryByLabelText("cells.rename")).not.toBeInTheDocument();
    });

    it("keeps the editor open and does not repoint the cell when the rename fails", async () => {
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
      });
      const updateSpy = server.mount(contract.protocols.updateProtocol, {
        status: 500,
        body: { message: "boom", statusCode: 500 },
      });
      const onUpdate = vi.fn();

      const user = userEvent.setup();
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={onUpdate} onDelete={vi.fn()} />,
      );

      await user.click(await screen.findByLabelText("cells.rename"));
      await user.clear(screen.getByLabelText("cells.rename"));
      await user.type(screen.getByLabelText("cells.rename"), "Taken");
      await user.click(screen.getByLabelText("cells.renameSave"));

      await waitFor(() => expect(updateSpy.called).toBe(true));
      expect(onUpdate).not.toHaveBeenCalled();
      expect(screen.getByLabelText("cells.renameSave")).toBeInTheDocument();
    });

    it("shows the conflict toast and keeps the editor open on a duplicate name", async () => {
      server.mount(contract.protocols.getProtocol, {
        body: createProtocolDetail({ id: "p1", code: [{ measurement: "light" }] }),
      });
      // The update contract has no typed 409; the backend signals a name clash
      // via a REPOSITORY_DUPLICATE code on a 400 body.
      server.use(
        http.patch(`${API_URL}/api/v1/protocols/:id`, () =>
          HttpResponse.json(
            { code: "REPOSITORY_DUPLICATE", message: "duplicate", statusCode: 400 },
            { status: 400 },
          ),
        ),
      );
      const { toast } = await import("@repo/ui/hooks/use-toast");
      const onUpdate = vi.fn();

      const user = userEvent.setup();
      render(
        <ProtocolCellComponent cell={makeProtocolCell()} onUpdate={onUpdate} onDelete={vi.fn()} />,
      );

      await user.click(await screen.findByLabelText("cells.rename"));
      await user.clear(screen.getByLabelText("cells.rename"));
      await user.type(screen.getByLabelText("cells.rename"), "Taken Name");
      await user.click(screen.getByLabelText("cells.renameSave"));

      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith({
          description: "cells.renameConflict",
          variant: "destructive",
        }),
      );
      expect(screen.getByLabelText("cells.renameSave")).toBeInTheDocument();
      expect(onUpdate).not.toHaveBeenCalled();
    });
  });
});
