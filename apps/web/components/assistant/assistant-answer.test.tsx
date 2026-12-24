import { createAssistantTurn } from "@/test/factories";
import { render, screen, userEvent, within } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import type {
  AssistantAnswer as Answer,
  AssistantSource,
  AssistantTurn,
} from "@repo/api/domains/assistant/assistant.schema";

import { AssistantAnswer } from "./assistant-answer";

const draw = (answer: Answer, state: AssistantTurn["state"] = "succeeded") =>
  render(<AssistantAnswer turn={createAssistantTurn({ state, answer })} />);

const text = (value: string): Answer[number] => ({ type: "text", text: value });
const source = (number: number, of: AssistantSource): Answer[number] => ({
  type: "source",
  number,
  source: of,
});
const step = (
  number: number,
  code: string,
  state: "started" | "finished" = "finished",
): Answer[number] => ({ type: "step", step: number, code: code as "docs", state });

const EXPERIMENT = "11111111-1111-4111-8111-111111111111";
const DATA: Extract<AssistantSource, { kind: "data" }> = {
  kind: "data",
  title: "Light response",
  path: `/platform/experiments/${EXPERIMENT}/data`,
  table: "Measurements",
  filters: [{ column: "light", operator: "equals", value: 1000 }],
  filterEvaluatedAt: null,
  flagged: null,
  join: null,
  aggregation: null,
  column: null,
  rows: 20,
  totalRows: 36,
};
const DOCS: Extract<AssistantSource, { kind: "docs" }> = {
  kind: "docs",
  title: "Measuring a curve",
  heading: "Before you start",
  url: "https://docs.example/curve#before-you-start",
  passage: "Dark-adapt the leaves.",
};
const MEMORY: AssistantSource = {
  kind: "memory",
  id: "44444444-4444-4444-8444-444444444444",
  text: "I use metric units",
};

const entries = () =>
  within(screen.getByRole("heading", { name: "sources.title" }).closest("section") ?? document.body)
    .getAllByRole("listitem")
    .map((item) => item.textContent);

describe("sources", () => {
  it("puts a numbered chip where a mark stands and marks its source when pressed", async () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockReturnValue();
    draw([
      source(1, DATA),
      source(2, DOCS),
      text("0.41 at strong light 【1】. Adapt leaves【2】."),
    ]);

    expect(screen.queryByText(/【/)).not.toBeInTheDocument();
    const chip = screen.getByRole("button", { name: "sources.name:2:Measuring a curve" });
    await userEvent.click(chip);

    expect(chip).toHaveAttribute("aria-pressed", "true");
    const entry = screen.getByText("Measuring a curve").closest("li");
    expect(entry).toHaveClass("bg-muted");
    expect(scroll.mock.contexts).toEqual([entry]);
    expect(entry).toHaveFocus();
  });

  it("shows no mark as text in code, an address, a link or HTML", () => {
    const { container } = draw([
      source(1, DOCS),
      text(
        "`0.41【1】` https://a.example/x【1】 [list【1】](/platform/experiments) ![leaf【1】](x.png)\n\n<div>held【1】</div>\n\n**bold【1】**",
      ),
    ]);

    expect(container).not.toHaveTextContent(/[【】]/);
    expect(container.innerHTML).not.toContain("%E3%80%90");
    expect(container.querySelector("a button")).toBeNull();
    expect(container.querySelector("a + button")).toHaveTextContent("1");
    expect(container).toHaveTextContent("<div>held");
  });

  it("says what was read, and leaves out what is not set", () => {
    draw([
      source(1, DATA),
      source(2, {
        ...DATA,
        title: "Drought",
        path: "/platform/experiments/drought/data",
        filters: [{ column: "time", operator: "between", value: { last: 24, unit: "hours" } }],
        filterEvaluatedAt: "2026-12-24T10:00:00.000Z",
        flagged: "exclude",
        join: {
          tableName: "Weather",
          matchColumn: "plot",
          primaryTimeColumn: "time",
          secondaryTimeColumn: "time",
          toleranceMinutes: 5,
        },
        aggregation: {
          functions: [{ column: "phi2", function: "avg" }],
          groupBy: [{ column: "line" }],
        },
        rows: 4,
        totalRows: null,
      }),
      source(3, {
        ...DATA,
        title: "Lines",
        path: "/platform/experiments/lines/data",
        filters: [],
        column: "line",
        rows: 3,
        totalRows: null,
      }),
      text("【1】【2】【3】"),
    ]);

    const [read, summary, values] = entries();
    expect(read).toBe("1Light responseMeasurements · light = 1000 · sources.rows:36");
    expect(summary).toMatch(
      /time: dataFilters\.presetLast24h · sources\.flagged\.exclude · sources\.calculatedBy:.*phi2.*:line · sources\.groups:4/,
    );
    expect(summary).toContain("sources.join:Weather:plot:5");
    expect(summary).toMatch(/sources\.evaluatedAt:2026-12-24/);
    expect(values).toBe("3LinesMeasurements · sources.column:line · sources.values:3");
  });

  it("lists sources that read the same once, with both numbers and what differs", () => {
    draw([
      source(1, DOCS),
      source(2, { ...DOCS, passage: "Clamp the leaf flat." }),
      source(3, DATA),
      source(4, { ...DATA, filters: [], totalRows: 90 }),
      text("【1】【2】【3】【4】"),
    ]);

    const [docs, data, ...others] = entries();
    expect(others).toEqual([]);
    expect(docs).toMatch(
      /^1, 2Measuring a curve1: .*Dark-adapt the leaves\..*2: .*Clamp the leaf flat\./,
    );
    expect(data).toBe(
      "3, 4Light response3: Measurements · light = 1000 · sources.rows:364: Measurements · sources.rows:90",
    );
  });

  it("lists an experiment and its data once, and leads to both pages", () => {
    draw([
      source(1, {
        kind: "item",
        itemType: "experiment",
        title: DATA.title,
        path: `/platform/experiments/${EXPERIMENT}`,
      }),
      source(2, DATA),
      text("【1】【2】"),
    ]);

    expect(entries()).toEqual([
      "1, 2Light response1: kinds.experiment2: Measurements · light = 1000 · sources.rows:36",
    ]);
    expect(screen.getByRole("link", { name: "Light response" })).toHaveAttribute(
      "href",
      `/en-US/platform/experiments/${EXPERIMENT}/data`,
    );
    expect(screen.getByRole("link", { name: "kinds.experiment" })).toHaveAttribute(
      "href",
      `/en-US/platform/experiments/${EXPERIMENT}`,
    );
  });

  it("numbers the listed sources without a gap", () => {
    const unknown = { kind: "hologram", title: "New" } as unknown as AssistantSource;
    draw([
      source(1, MEMORY),
      source(2, unknown),
      source(3, DOCS),
      text("In metric units【1】. New【2】. Adapt【3】."),
    ]);

    expect(
      screen.getByRole("button", { name: "sources.name:1:Measuring a curve" }),
    ).toHaveTextContent(/^1$/);
    expect(entries()).toHaveLength(1);
    expect(screen.queryByText(/hologram|New$/)).not.toBeInTheDocument();
  });

  it("opens a page of openJII here, and the docs and a paper in a new tab", () => {
    draw([
      source(1, {
        kind: "item",
        itemType: "protocol",
        title: "Fast curve",
        path: `/platform/protocols/${EXPERIMENT}`,
      }),
      source(2, DOCS),
      source(3, {
        ...DOCS,
        kind: "paper",
        title: "Light and leaves",
        heading: null,
        authors: ["A. Leaf", "B. Stem"],
        year: 2024,
        licence: "CC BY 4.0",
      }),
      text("【1】【2】【3】"),
    ]);

    const item = screen.getByRole("link", { name: "Fast curve" });
    expect(item).toHaveAttribute("href", `/en-US/platform/protocols/${EXPERIMENT}`);
    expect(item).not.toHaveAttribute("target");
    expect(entries()[0]).toBe("1Fast curvekinds.protocol");
    expect(screen.getByRole("link", { name: /^sources\.openDocs/, hidden: true })).toHaveAttribute(
      "target",
      "_blank",
    );
    expect(entries()[2]).toContain("A. Leaf, B. Stem · 2024 · CC BY 4.0");
  });

  it("shows HTML in a title and a passage as text", () => {
    const { container } = draw([
      source(1, { ...DOCS, title: "<b>Curve</b>", passage: "<img src=x onerror=alert(1)>" }),
      text("Adapt【1】."),
    ]);

    expect(screen.getByText("<b>Curve</b>")).toBeVisible();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(container.querySelector("img, li b")).toBeNull();
  });

  it("lists the sources once the answer is over", () => {
    const answer = [source(1, DOCS), text("Adapt【1】. Then")];
    const { unmount } = draw(answer, "running");
    expect(screen.getByRole("button", { name: /^sources\.name:1/ })).toBeDisabled();
    expect(screen.queryByRole("heading", { name: "sources.title" })).not.toBeInTheDocument();
    unmount();

    draw(answer, "stopped");
    expect(screen.getByRole("button", { name: /^sources\.name:1/ })).toBeEnabled();
    expect(screen.getByRole("heading", { name: "sources.title" })).toBeVisible();
  });
});

describe("steps", () => {
  it("shows a line for each lookup while the answer arrives, and skips an unknown one", () => {
    draw([step(1, "experiment"), step(2, "teleport"), step(3, "docs", "started")], "running");

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "steps.experiment.finished",
      "steps.docs.started",
    ]);
    expect(screen.queryByText("answer.working")).not.toBeInTheDocument();
  });

  it("folds them into one line after the answer, where nothing turns any more", async () => {
    const { container } = draw(
      [
        step(1, "operations"),
        step(2, "platform"),
        step(3, "docs"),
        step(4, "platform"),
        step(5, "measurements", "started"),
        text("Line B"),
      ],
      "stopped",
    );

    const line = screen.getByText(
      "steps.platform.finished · steps.docs.finished · steps.measurements.started",
    );
    expect(line).toBeVisible();
    expect(container.querySelector("details")).not.toHaveAttribute("open");
    await userEvent.click(line);
    expect(screen.getByText("steps.title")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "steps.platform.finished",
      "steps.docs.finished",
      "steps.measurements.started",
    ]);
    expect(container.querySelector(".animate-spin")).toBeNull();
  });

  it("says nothing of a step that only found out what can be looked up", () => {
    const { container } = draw([step(1, "operations"), text("Line B")]);
    expect(container.querySelector("details")).toBeNull();
  });
});
