import { createMacro, createProtocol, createProtocolMacroEntry } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, within } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { contract } from "@repo/api/contract";

import { AnalysisPanel } from "../analysis-panel";

const macros = [
  createMacro({ id: "macro-1", name: "Temperature Plot", language: "python", sortOrder: 1 }),
  createMacro({ id: "macro-2", name: "Humidity Analysis", language: "r" }),
  createMacro({ id: "macro-3", name: "Statistical Summary", language: "javascript" }),
];

const warning = "experiments.macroIncompatibilityWarning";
const recommended = "common.compatibleWithProtocol";

function mountCompatible(indices: number[]) {
  return server.mount(contract.protocols.listCompatibleMacros, {
    body: indices.map((index) =>
      createProtocolMacroEntry({ protocolId: "proto-1", macro: macros[index] }),
    ),
  });
}

describe("AnalysisPanel protocol-macro compatibility", () => {
  beforeEach(() => {
    server.mount(contract.macros.listMacros, { body: macros });
    server.mount(contract.protocols.getProtocol, {
      body: createProtocol({ id: "proto-1", name: "Upstream Protocol" }),
    });
  });

  it("skips compatibility checks and warnings without an upstream protocol", async () => {
    const spy = mountCompatible([0, 1]);
    render(<AnalysisPanel selectedMacroId="macro-3" onChange={vi.fn()} />);
    await userEvent.click(screen.getByRole("combobox"));
    await screen.findByText("common.preferred");
    expect(spy.called).toBe(false);
    expect(screen.queryByText(warning)).toBeNull();
    expect(screen.queryByText(recommended)).toBeNull();
  });

  it("warns when the selected macro is incompatible", async () => {
    const spy = mountCompatible([0, 1]);
    render(
      <AnalysisPanel selectedMacroId="macro-3" onChange={vi.fn()} upstreamProtocolId="proto-1" />,
    );
    await screen.findByText(warning);
    expect(spy.params.id).toBe("proto-1");
  });

  it("does not warn when the selected macro is compatible", async () => {
    mountCompatible([0, 1]);
    render(
      <AnalysisPanel selectedMacroId="macro-1" onChange={vi.fn()} upstreamProtocolId="proto-1" />,
    );
    await userEvent.click(screen.getByRole("combobox"));
    await screen.findByText(recommended);
    expect(screen.queryByText(warning)).toBeNull();
  });

  it("preserves server ranking and preferred badges without compatible macros", async () => {
    const spy = mountCompatible([]);
    render(
      <AnalysisPanel selectedMacroId="macro-3" onChange={vi.fn()} upstreamProtocolId="proto-1" />,
    );
    await userEvent.click(screen.getByRole("combobox"));
    await screen.findByText("common.preferred");
    expect(spy.called).toBe(true);
    expect(screen.getAllByRole("option").map((row) => row.dataset.value)).toEqual([
      "macro-1",
      "macro-2",
    ]);
    expect(screen.queryByText(warning)).toBeNull();
    expect(screen.queryByText(recommended)).toBeNull();
  });

  it("ranks compatible macros first in relevance order and badges only those rows", async () => {
    mountCompatible([2, 1]);
    render(<AnalysisPanel onChange={vi.fn()} upstreamProtocolId="proto-1" />);
    await userEvent.click(screen.getByRole("combobox"));
    await screen.findAllByText(recommended);
    const rows = screen.getAllByRole("option");
    expect(rows.map((row) => row.dataset.value)).toEqual(["macro-2", "macro-3", "macro-1"]);
    expect(within(rows[0]).getByText(recommended)).toBeInTheDocument();
    expect(within(rows[1]).getByText(recommended)).toBeInTheDocument();
    expect(within(rows[2]).queryByText(recommended)).toBeNull();
    expect(screen.queryByText("common.preferred")).toBeNull();
    expect(screen.queryByText(warning)).toBeNull();
  });
});
