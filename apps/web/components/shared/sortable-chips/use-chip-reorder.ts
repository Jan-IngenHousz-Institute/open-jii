"use client";

import { KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import type { DragMoveEvent, DragStartEvent, KeyboardCoordinateGetter } from "@dnd-kit/core";
import type { SortingStrategy } from "@dnd-kit/sortable";
import { arrayMove } from "@dnd-kit/sortable";
import { getEventCoordinates, isKeyboardEvent } from "@dnd-kit/utilities";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

/**
 * The chips are reordered for real while a drag runs, so the row reflows at the chips' own
 * widths; no chip is moved into another's slot by a transform.
 */
export const reflowStrategy: SortingStrategy = () => null;

const sameOrder = (a: string[], b: string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

const sameMembers = (a: string[], b: string[]) => sameOrder([...a].sort(), [...b].sort());

interface Point {
  x: number;
  y: number;
}

/**
 * Where the pointer would put the dragged chip: on the line under the pointer (or the nearest
 * line), after every other chip on it whose middle lies left of the pointer. A line that holds
 * only the dragged chip leaves the order as it is. Layout offsets are read rather than screen
 * boxes, so chips still sliding to a new place count where they will land.
 */
function insertionOrder(list: HTMLElement, order: string[], dragged: string, at: Point) {
  const chips = [...list.querySelectorAll<HTMLElement>("li[data-sortable-chip]")].map((item) => ({
    id: item.dataset.sortableChip ?? "",
    left: item.offsetLeft,
    top: item.offsetTop,
    width: item.offsetWidth,
    height: item.offsetHeight,
  }));
  const distance = ({ top, height }: { top: number; height: number }) =>
    at.y < top ? top - at.y : at.y > top + height ? at.y - top - height : 0;
  const nearest = chips.reduce((best, chip) => (distance(chip) < distance(best) ? chip : best));
  const line = chips
    .filter((chip) => chip.top === nearest.top && chip.id !== dragged)
    .sort((a, b) => a.left - b.left);
  if (line.length === 0) return null;
  const before = line.filter((chip) => chip.left + chip.width / 2 < at.x).length;

  const rest = order.filter((id) => id !== dragged);
  const index =
    before < line.length
      ? rest.indexOf(line[before].id)
      : rest.indexOf(line[line.length - 1].id) + 1;
  return [...rest.slice(0, index), dragged, ...rest.slice(index)];
}

/** Drag state for a row of chips: a new order is reported only on the drop. */
export function useChipReorder(
  shown: string[],
  onReorder: (order: string[], from: string[]) => void,
) {
  const [dragOrder, setDragOrder] = useState<string[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  // Read by the sensors and handlers while a drag runs; sensor options are fixed when it starts.
  const liveOrder = useRef<string[] | null>(null);
  // Where the list was when a pointer drag began; null while the keyboard drags.
  const listOrigin = useRef<Point | null>(null);
  // The ids the drag began with: if they change before the drop, its order is out of date.
  const startIds = useRef<string[]>([]);

  const apply = (next: string[]) => {
    liveOrder.current = next;
    setDragOrder(next);
  };

  const finish = () => {
    liveOrder.current = null;
    listOrigin.current = null;
    setDragOrder(null);
    setActiveId(null);
  };

  // Left and right move the chip one place along the order, whatever line the neighbour is on;
  // the move happens here, so nothing measured afterwards can move it again. Up and down do
  // nothing: left and right already reach every place, one at a time.
  const keyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
    const step = event.code === "ArrowRight" ? 1 : event.code === "ArrowLeft" ? -1 : 0;
    if (event.code === "ArrowUp" || event.code === "ArrowDown") event.preventDefault();
    if (!step) return undefined;
    event.preventDefault();
    const { active, activeNode } = args.context;
    const order = liveOrder.current;
    const list = activeNode?.parentElement;
    if (!active || !activeNode || !list || !order) return undefined;
    const from = order.indexOf(String(active.id));
    const to = from + step;
    if (to < 0 || to >= order.length) return undefined;
    // Moved at once, so the row has re-wrapped and the copy is sent to the chip's own new place.
    flushSync(() => apply(arrayMove(order, from, to)));
    const box = list.getBoundingClientRect();
    return { x: box.left + activeNode.offsetLeft, y: box.top + activeNode.offsetTop };
  };

  // A touch drag starts after a hold, so a finger that moves at once still scrolls the page.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardCoordinates }),
  );

  const onDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    const box = isKeyboardEvent(activatorEvent) ? null : listRef.current?.getBoundingClientRect();
    listOrigin.current = box ? { x: box.left, y: box.top } : null;
    startIds.current = shown;
    liveOrder.current = shown;
    setDragOrder(shown);
    setActiveId(String(active.id));
  };

  // Mouse and touch: the pointer decides, as an insertion point. dnd-kit's delta already counts
  // any scrolling since the drag began, so the pointer is placed against the list as it was then.
  const onDragMove = ({ active, activatorEvent, delta }: DragMoveEvent) => {
    const origin = listOrigin.current;
    const start = getEventCoordinates(activatorEvent);
    const current = liveOrder.current;
    if (!origin || !start || !current || !listRef.current) return;
    const at = { x: start.x + delta.x - origin.x, y: start.y + delta.y - origin.y };
    const next = insertionOrder(listRef.current, current, String(active.id), at);
    if (next && !sameOrder(next, current)) apply(next);
  };

  // Nothing is reported from a list that is gone, or for ids that changed while the chip was lifted.
  const onDragEnd = () => {
    const final = liveOrder.current;
    finish();
    if (!final || !listRef.current || !sameMembers(startIds.current, shown)) return;
    if (!sameOrder(final, shown)) onReorder(final, startIds.current);
  };

  return {
    order: dragOrder ?? shown,
    activeId,
    listRef,
    contextProps: {
      sensors,
      onDragStart,
      onDragMove,
      onDragEnd,
      onDragCancel: finish,
    },
  };
}
