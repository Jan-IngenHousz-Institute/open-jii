import { act, fireEvent, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { X } from "lucide-react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SortableChipList } from "./sortable-chip-list";

/** A row the way a caller holds it: the parent keeps the order it is told about. */
function Example({
  initial,
  onReorder,
  reorderable = true,
  waiting = false,
}: {
  initial: string[];
  onReorder: (order: string[]) => void;
  reorderable?: boolean;
  waiting?: boolean;
}) {
  const [ids, setIds] = useState(initial);
  return (
    <SortableChipList
      ids={ids}
      onReorder={(order) => {
        onReorder(order);
        setIds(order);
      }}
      reorderable={reorderable}
      waiting={waiting}
      label={(id) => id}
      handleLabel={(id) => `Move ${id}`}
      trailing={(id, { copy }) =>
        copy ? (
          <button type="button" tabIndex={-1}>
            <X aria-hidden />
          </button>
        ) : (
          <button type="button" aria-label={`Remove ${id}`}>
            <X aria-hidden />
          </button>
        )
      }
      after={() => (
        <li>
          <button type="button" onClick={() => setIds((current) => [...current, "rice"])}>
            Add
          </button>
        </li>
      )}
    />
  );
}

describe("SortableChipList", () => {
  const LONG = "leaf gas exchange under combined drought";
  // Widths as the page draws these chips at 1280: nine fill two lines of an 800px row.
  const widths: Record<string, number> = {
    "photosynthetic efficiency": 192,
    "drought tolerance": 148,
    cowpea: 91,
    "chlorophyll fluorescence": 188,
    landraces: 102,
    "stomatal conductance": 173,
    "water use efficiency": 162,
    "West Africa": 113,
    "leaf temperature": 141,
    [LONG]: 300,
    rice: 46,
    maize: 56,
  };
  const nine = Object.keys(widths).slice(0, 9);
  const GAP = 8;
  const HEIGHT = 30;
  // The list sits away from the corner of a page scrolled down, so the pointer must be placed
  // against the list's own box.
  const LIST = { left: 160, top: 200 };
  const SCROLL = 60;
  let row = 800;

  /** A wrapping row laid out the way flex-wrap does it, in the current DOM order. */
  function layout(list: Element) {
    const boxes = new Map<Element, DOMRect>();
    let x = 0;
    let y = 0;
    for (const item of list.children) {
      const width = widths[(item as HTMLElement).dataset.sortableChip ?? ""] ?? 110;
      if (x > 0 && x + width > row) {
        x = 0;
        y += HEIGHT + GAP;
      }
      boxes.set(item, new DOMRect(x, y, width, HEIGHT));
      x += width + GAP;
    }
    return boxes;
  }

  /** The layout box, in the list's coordinates; the carried copy starts from its chip's place. */
  const boxOf = (element: HTMLElement) => {
    const copied = element.closest("[inert]")?.textContent;
    const item = copied ? chip(copied) : element.closest("li");
    if (!item?.parentElement) return new DOMRect(0, 0, row, 6 * (HEIGHT + GAP));
    return layout(item.parentElement).get(item) ?? new DOMRect();
  };
  const onScreen = (box: DOMRect) =>
    new DOMRect(box.x + LIST.left, box.y + LIST.top - SCROLL, box.width, box.height);

  beforeEach(() => {
    row = 800;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return onScreen(boxOf(this));
    });
    for (const [name, read] of [
      ["offsetLeft", (box: DOMRect) => box.x],
      ["offsetTop", (box: DOMRect) => box.y],
      ["offsetWidth", (box: DOMRect) => box.width],
      ["offsetHeight", (box: DOMRect) => box.height],
    ] as const) {
      vi.spyOn(HTMLElement.prototype, name, "get").mockImplementation(function (this: HTMLElement) {
        return read(boxOf(this));
      });
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function chip(interest: string) {
    const item = document.querySelector<HTMLElement>(`li[data-sortable-chip="${interest}"]`);
    if (!item) throw new Error(`no chip for ${interest}`);
    return item;
  }
  const handle = (interest: string) => screen.getByRole("button", { name: `Move ${interest}` });
  const order = () =>
    [...document.querySelectorAll<HTMLElement>("li[data-sortable-chip]")].map(
      (item) => item.dataset.sortableChip,
    );
  /** The list with one chip moved to sit before another, or last. */
  const placed = (list: string[], dragged: string, before: string | null) => {
    const rest = list.filter((interest) => interest !== dragged);
    const at = before === null ? rest.length : rest.indexOf(before);
    return [...rest.slice(0, at), dragged, ...rest.slice(at)];
  };

  function setup(ids = nine, onReorder = vi.fn()) {
    render(<Example initial={ids} onReorder={onReorder} />);
    return { onReorder, user: userEvent.setup() };
  }

  // dnd-kit's keyboard sensor: space lifts, arrows move, space drops.
  async function lift(user: ReturnType<typeof userEvent.setup>, interest: string) {
    handle(interest).focus();
    await user.keyboard("[Space]");
  }
  async function move(user: ReturnType<typeof userEvent.setup>, interest: string, keys: string[]) {
    await lift(user, interest);
    for (const key of keys) await user.keyboard(`[${key}]`);
    await user.keyboard("[Space]");
  }

  // The mouse: a press on a chip's handle, then moves in the list's own coordinates.
  function press(interest: string, element = handle(interest)) {
    const box = boxOf(chip(interest));
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const screenAt = onScreen(new DOMRect(at.x, at.y));
    fireEvent.mouseDown(element, { button: 0, clientX: screenAt.x, clientY: screenAt.y });
    return at;
  }
  async function pointTo(x: number, y: number) {
    const at = onScreen(new DOMRect(x, y));
    await act(async () => {
      fireEvent.mouseMove(document, { clientX: at.x, clientY: at.y });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it.each([
    [
      "landraces left, a 720px row",
      720,
      nine,
      "landraces",
      "ArrowLeft",
      "chlorophyll fluorescence",
    ],
    [
      "a 40-character label left, between two short ones",
      800,
      ["rice", LONG, "maize"],
      LONG,
      "ArrowLeft",
      "rice",
    ],
    [
      "a 40-character label right, between two short ones",
      800,
      ["rice", LONG, "maize"],
      LONG,
      "ArrowRight",
      null,
    ],
  ] as const)(
    "reports the new order once on a keyboard drop, one place per left or right press: %s",
    async (_, width, list, dragged, key, before) => {
      row = width;
      const { onReorder, user } = setup([...list]);

      await move(user, dragged, [key]);

      const moved = placed([...list], dragged, before);
      await waitFor(() => expect(onReorder).toHaveBeenCalledTimes(1));
      expect(onReorder).toHaveBeenCalledWith(moved);
      expect(order()).toEqual(moved);
    },
  );

  it("leaves a lifted chip where it is on ArrowUp and ArrowDown", async () => {
    // At 720px "landraces" starts the middle of three lines, with a line above and below.
    row = 720;
    const { onReorder, user } = setup();

    await move(user, "landraces", ["ArrowUp", "ArrowDown", "ArrowDown", "ArrowUp", "ArrowDown"]);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order()).toEqual(nine);
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("sends nothing during a drag, nor when it ends where it began", async () => {
    const { onReorder, user } = setup();

    await lift(user, "photosynthetic efficiency");
    await user.keyboard("[ArrowRight]");
    await user.keyboard("[ArrowRight]");
    await waitFor(() =>
      expect(order()).toEqual(
        placed(nine, "photosynthetic efficiency", "chlorophyll fluorescence"),
      ),
    );
    expect(onReorder).not.toHaveBeenCalled();
    await user.keyboard("[ArrowLeft]");
    await user.keyboard("[ArrowLeft]");
    await user.keyboard("[Space]");

    await waitFor(() => expect(order()).toEqual(nine));
    expect(onReorder).not.toHaveBeenCalled();
    expect(handle("photosynthetic efficiency")).toHaveFocus();
  });

  it("puts the chips back as they were when a drag that moved them is cancelled", async () => {
    const { onReorder, user } = setup();

    await lift(user, "photosynthetic efficiency");
    await user.keyboard("[ArrowRight]");
    await waitFor(() => expect(order()[0]).toBe("drought tolerance"));
    await user.keyboard("{Escape}");

    await waitFor(() => expect(order()).toEqual(nine));
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("reports nothing on a drop when the chips changed during the drag, and shows them", async () => {
    const { onReorder, user } = setup();

    await lift(user, "photosynthetic efficiency");
    await user.keyboard("[ArrowRight]");
    await waitFor(() => expect(order()[0]).toBe("drought tolerance"));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await user.keyboard("[Space]");

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onReorder).not.toHaveBeenCalled();
    expect(order()).toEqual([...nine, "rice"]);
  });

  it("reports the order the drag began from when the same chips arrive in another order", async () => {
    const onReorder = vi.fn();
    function Reordered() {
      const [ids, setIds] = useState(nine);
      return (
        <>
          <SortableChipList
            ids={ids}
            onReorder={onReorder}
            reorderable
            waiting={false}
            label={(id) => id}
            handleLabel={(id) => `Move ${id}`}
          />
          <button type="button" onClick={() => setIds([...nine].reverse())}>
            Reorder elsewhere
          </button>
        </>
      );
    }
    const user = userEvent.setup();
    render(<Reordered />);

    await lift(user, "photosynthetic efficiency");
    await user.keyboard("[ArrowRight]");
    fireEvent.click(screen.getByRole("button", { name: "Reorder elsewhere" }));
    await user.keyboard("[Space]");

    await waitFor(() => expect(onReorder).toHaveBeenCalledTimes(1));
    expect(onReorder.mock.calls[0][1]).toEqual(nine);
  });

  it("reports nothing when a drag ends after the list is gone", async () => {
    const onReorder = vi.fn();
    function Leaving() {
      const [shown, setShown] = useState(true);
      return (
        <>
          {shown ? <Example initial={nine} onReorder={onReorder} /> : null}
          <button type="button" onClick={() => setShown(false)}>
            Leave
          </button>
        </>
      );
    }
    const user = userEvent.setup();
    render(<Leaving />);

    await lift(user, "photosynthetic efficiency");
    await user.keyboard("[ArrowRight]");
    await waitFor(() => expect(order()[0]).toBe("drought tolerance"));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await user.keyboard("[Space]");

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order()).toEqual([]);
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("dims the lifted chip's place and carries an inert copy of it", async () => {
    const { user } = setup();

    await lift(user, "cowpea");

    await waitFor(() => expect(chip("cowpea")).toHaveClass("opacity-40"));
    const copy = screen.getAllByText("cowpea").find((text) => !text.closest("li"));
    expect(copy).toBeDefined();
    expect(copy?.closest("[inert]")).toBeInTheDocument();
    await user.keyboard("{Escape}");
  });

  it("offers no handle with a single chip", () => {
    setup(["cowpea"]);

    expect(screen.queryByRole("button", { name: "Move cowpea" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove cowpea" })).toBeInTheDocument();
  });

  it("starts no drag while waiting, though the handle stays", async () => {
    const onReorder = vi.fn();
    const user = userEvent.setup();
    render(<Example initial={nine} onReorder={onReorder} waiting />);

    await move(user, "photosynthetic efficiency", ["ArrowRight"]);

    expect(order()).toEqual(nine);
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("offers no handle when the chips are not reorderable", () => {
    render(<Example initial={nine} onReorder={vi.fn()} reorderable={false} />);

    expect(screen.queryByRole("button", { name: /^Move / })).not.toBeInTheDocument();
    expect(screen.getByText("landraces")).toBeInTheDocument();
  });

  it("puts a long chip between two short ones on the other line by pointer, and reports only on the drop", async () => {
    const { onReorder } = setup();

    const start = press("photosynthetic efficiency");
    // Toward the gap after West Africa, wherever the row shows it as it reflows.
    for (let step = 1; step <= 12; step++) {
      const left = boxOf(chip("West Africa"));
      const gap = { x: left.x + left.width + GAP / 2, y: left.y + HEIGHT / 2 };
      await pointTo(
        start.x + ((gap.x - start.x) * step) / 12,
        start.y + ((gap.y - start.y) * step) / 12,
      );
    }
    const between = placed(nine, "photosynthetic efficiency", "leaf temperature");
    expect(order()).toEqual(between);
    expect(onReorder).not.toHaveBeenCalled();

    fireEvent.mouseUp(document);
    await waitFor(() => expect(onReorder).toHaveBeenCalledTimes(1));
    expect(onReorder).toHaveBeenCalledWith(between);
  });

  it("places a chip by where the pointer is in the list, wherever the list sits on the page", async () => {
    const { onReorder } = setup();

    const start = press("leaf temperature");
    await pointTo(start.x - 6, start.y);
    // The first half of the first chip on line one.
    await pointTo(10, HEIGHT / 2);
    fireEvent.mouseUp(document);

    await waitFor(() => expect(onReorder).toHaveBeenCalledTimes(1));
    expect(onReorder).toHaveBeenCalledWith(
      placed(nine, "leaf temperature", "photosynthetic efficiency"),
    );
  });

  it("changes the order once per chip passed on a steady drag, and not at all while held still", async () => {
    setup();

    const start = press("stomatal conductance");
    const y = HEIGHT / 2;
    await pointTo(start.x, y);
    await pointTo(2, y);
    const seen = [order().join("|")];
    for (let x = 4; x <= row - 4; x += 4) {
      await pointTo(x, y);
      const now = order().join("|");
      if (now !== seen[seen.length - 1]) seen.push(now);
    }
    const positions = seen.map((line) => line.split("|").indexOf("stomatal conductance"));
    expect(new Set(seen).size).toBe(seen.length);
    expect(positions.slice(1).map((position, index) => position - positions[index])).toEqual(
      positions.slice(1).map(() => 1),
    );
    // Held still: dnd-kit only reports a move that changes the offset, so nudge by a pixel.
    const held = order().join("|");
    for (let i = 0; i < 6; i++) await pointTo(row - 4 - (i % 2), y);
    expect(order().join("|")).toBe(held);
    fireEvent.mouseUp(document);
  });

  it("keeps a chip alone on its line in place when it is grabbed and nudged, and reports nothing", async () => {
    row = 320;
    const { onReorder } = setup();

    for (const lone of ["photosynthetic efficiency", "leaf temperature"]) {
      const start = press(lone);
      for (let i = 5; i <= 12; i++) {
        await pointTo(start.x + i * 0.5, start.y);
        expect(order()).toEqual(nine);
      }
      fireEvent.mouseUp(document);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onReorder).not.toHaveBeenCalled();
  });

  it("moves a chip alone on its line onto another line it is dragged to", async () => {
    row = 320;
    const { onReorder } = setup();

    // At 320px "leaf temperature" is alone on the last line; carry it to after "drought tolerance".
    const start = press("leaf temperature");
    const target = boxOf(chip("drought tolerance"));
    await pointTo(start.x, start.y - 6);
    await pointTo(target.x + target.width - 4, target.y + HEIGHT / 2);
    fireEvent.mouseUp(document);

    await waitFor(() => expect(onReorder).toHaveBeenCalledTimes(1));
    expect(onReorder).toHaveBeenCalledWith(placed(nine, "leaf temperature", "cowpea"));
  });

  it("slides a chip the row re-wraps around without changing its index", async () => {
    // Frames run only when the test says, so the one frame the inverse transform lasts is seen.
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    setup();

    // Carrying the first chip to before "leaf temperature" moves "leaf temperature" along its
    // line while its index stays the same.
    const start = press("photosynthetic efficiency");
    const before = boxOf(chip("leaf temperature"));
    const left = boxOf(chip("West Africa"));
    await pointTo(start.x + 6, start.y);
    await pointTo(left.x + left.width - 4, left.y + HEIGHT / 2);
    const after = boxOf(chip("leaf temperature"));
    expect(after.x).not.toBe(before.x);

    expect(chip("leaf temperature").style.transform).toBe(
      `translate(${before.x - after.x}px, ${before.y - after.y}px)`,
    );

    act(() => {
      vi.advanceTimersToNextFrame();
    });
    expect(chip("leaf temperature").style.transform).toBe("");
    fireEvent.mouseUp(document);
  });
});
