import { render, userEvent, within } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import type { FieldChoice } from "./field-choice-row";
import { FieldChoiceTable } from "./field-choice-table";

type Key = "colour" | "size" | "shape" | "note";

const choice = (key: Key, overrides: Partial<FieldChoice<Key>> = {}): FieldChoice<Key> => ({
  key,
  label: `The ${key}`,
  current: `old ${key}`,
  incoming: `new ${key}`,
  state: "tickable",
  startsTicked: false,
  ...overrides,
});

function renderTable(choices: (ticked: readonly Key[]) => FieldChoice<Key>[], disabled = false) {
  const { container } = render(
    <FieldChoiceTable<Key>
      choices={choices}
      headings={{ field: "Field", current: "Ours", incoming: "Theirs" }}
      tickLabel={(label) => `Take ${label}`}
      alreadyMatches="Same already"
      disabled={disabled}
    >
      {({ table, selected }) => (
        <>
          {table}
          <output>{selected.join(",") || "none"}</output>
          <output aria-label="count">{selected.length}</output>
        </>
      )}
    </FieldChoiceTable>,
  );
  const view = within(container);
  return {
    view,
    tick: (key: Key) => view.getByRole("checkbox", { name: `Take The ${key}` }),
    row: (key: Key) => {
      const row = view.getByRole("checkbox", { name: `Take The ${key}` }).closest("tr");
      if (!row) throw new Error(`no row for ${key}`);
      return row;
    },
    selected: () => container.querySelector("output")?.textContent,
  };
}

describe("<FieldChoiceTable />", () => {
  it("shows the headings and, per row, the tick beside the label and both values", () => {
    const { view, row } = renderTable(() => [choice("colour")]);

    expect(view.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Field",
      "Ours",
      "Theirs",
    ]);
    const cells = within(row("colour")).getAllByRole("cell");
    expect(cells).toHaveLength(3);
    expect(within(cells[0]).getByRole("checkbox")).toBeInTheDocument();
    expect(cells[0]).toHaveTextContent("The colour");
    expect(cells[1]).toHaveTextContent("old colour");
    expect(cells[2]).toHaveTextContent("new colour");
    expect(view.getByRole("table")).toHaveClass("table-fixed");
  });

  it("lets a tickable row be ticked, and shows it plainly", () => {
    const { tick, row } = renderTable(() => [choice("colour")]);

    expect(tick("colour")).toBeEnabled();
    expect(row("colour")).not.toHaveClass("text-muted-foreground");
    expect(within(row("colour")).queryByText("Same already")).toBeNull();
  });

  it("mutes a matching row, badges it and keeps its tick off", () => {
    const { tick, row } = renderTable(() => [
      choice("colour", { state: "matches", startsTicked: true }),
    ]);

    expect(tick("colour")).toBeDisabled();
    expect(tick("colour")).not.toBeChecked();
    expect(row("colour")).toHaveClass("bg-muted/50", "text-muted-foreground");
    expect(within(row("colour")).getByText("Same already")).toBeInTheDocument();
  });

  it("mutes a blocked row with its reason and no badge", () => {
    const { tick, row } = renderTable(() => [
      choice("colour", { state: "blocked", incoming: "They have none", notes: <p>Why not</p> }),
    ]);

    expect(tick("colour")).toBeDisabled();
    expect(row("colour")).toHaveClass("text-muted-foreground");
    expect(row("colour")).toHaveTextContent("They have none");
    expect(row("colour")).toHaveTextContent("Why not");
    expect(within(row("colour")).queryByText("Same already")).toBeNull();
  });

  it("opens with the tickable rows that start ticked, in the rows' order", () => {
    const { tick, selected } = renderTable(() => [
      choice("colour", { startsTicked: true }),
      choice("size"),
      choice("shape", { startsTicked: true }),
      choice("note", { state: "blocked", startsTicked: true }),
    ]);

    expect(tick("colour")).toBeChecked();
    expect(tick("size")).not.toBeChecked();
    expect(tick("shape")).toBeChecked();
    expect(tick("note")).not.toBeChecked();
    expect(selected()).toBe("colour,shape");
  });

  it("toggles a row and reports the ticked keys and their count", async () => {
    const user = userEvent.setup();
    const { view, tick, selected } = renderTable(() => [
      choice("colour", { startsTicked: true }),
      choice("size"),
      choice("shape"),
    ]);

    await user.click(tick("shape"));
    await user.click(tick("size"));
    expect(selected()).toBe("colour,size,shape");
    expect(view.getByLabelText("count")).toHaveTextContent("3");

    await user.click(tick("colour"));
    expect(tick("colour")).not.toBeChecked();
    expect(selected()).toBe("size,shape");
    expect(view.getByLabelText("count")).toHaveTextContent("2");
  });

  it("holds every tick while disabled", () => {
    const { tick } = renderTable(() => [choice("colour", { startsTicked: true })], true);

    expect(tick("colour")).toBeDisabled();
    expect(tick("colour")).toBeChecked();
  });

  it("follows rows that depend on another's tick, from opening on", async () => {
    const user = userEvent.setup();
    // The size can be taken only while the colour is.
    const choices = (ticked: readonly Key[]) => [
      choice("colour", { startsTicked: true }),
      choice("size", {
        state: ticked.includes("colour") ? "tickable" : "blocked",
        startsTicked: true,
      }),
    ];
    const { tick, selected } = renderTable(choices);

    expect(selected()).toBe("colour,size");

    await user.click(tick("colour"));
    expect(tick("size")).toBeDisabled();
    expect(tick("size")).not.toBeChecked();
    expect(selected()).toBe("none");

    // The size's tick went with it, so ticking the colour again does not bring it back.
    await user.click(tick("colour"));
    expect(tick("size")).toBeEnabled();
    expect(tick("size")).not.toBeChecked();
    expect(selected()).toBe("colour");
  });
});
