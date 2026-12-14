"use client";

import type { AnimateLayoutChanges } from "@dnd-kit/sortable";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { Badge } from "@repo/ui/components/badge";
import { usePrefersReducedMotion } from "@repo/ui/hooks/use-prefers-reduced-motion";
import { cn } from "@repo/ui/lib/utils";

interface SortableChipProps {
  id: string;
  label: string;
  /** The accessible name of the label, which is the drag handle. */
  handleLabel: string;
  /** Whether this chip takes part in reordering at all: never alone, never read-only. */
  draggable: boolean;
  /** No drag starts while this is true; the handle stays focusable. */
  waiting: boolean;
  /** What sits after the label inside the chip, such as a remove button. */
  children?: ReactNode;
}

// Chips that move while the order changes under a drag slide to their new place, across lines too.
const animateLayoutChanges: AnimateLayoutChanges = ({ isSorting, wasDragging }) =>
  isSorting || wasDragging;

export function SortableChip({
  id,
  label,
  handleLabel,
  draggable,
  waiting,
  children,
}: SortableChipProps) {
  const {
    active,
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled: !draggable || waiting, animateLayoutChanges });
  const reduceMotion = usePrefersReducedMotion();
  const item = useRef<HTMLLIElement | null>(null);
  const place = useRef<{ left: number; top: number } | null>(null);
  const frame = useRef(0);
  const dragged = useRef(false);

  // dnd-kit slides a chip only when its index changes. A chip the row re-wraps around moves
  // without one, so during a drag, and as it ends, it slides here from where it was drawn.
  useLayoutEffect(() => {
    const node = item.current;
    const list = node?.parentElement;
    if (!node || !list) return;
    const was = place.current;
    const now = { left: node.offsetLeft, top: node.offsetTop };
    place.current = now;
    const dragging = active !== null || dragged.current;
    dragged.current = active !== null;
    if (!dragging || transform || reduceMotion || !was) return;
    if (was.left === now.left && was.top === now.top) return;
    const drawn = node.getBoundingClientRect();
    const origin = list.getBoundingClientRect();
    const x = drawn.left - origin.left - now.left + was.left - now.left;
    const y = drawn.top - origin.top - now.top + was.top - now.top;
    node.style.transition = "none";
    node.style.transform = `translate(${x}px, ${y}px)`;
    // Compared as the browser stores it, which rounds the numbers.
    const from = node.style.transform;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      if (node.style.transform !== from) return;
      node.style.transition = "transform 200ms ease";
      node.style.transform = "";
      node.addEventListener("transitionend", () => (node.style.transition = ""), { once: true });
    });
  });
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  return (
    // While dragged, the chip stays in the row as its own placeholder; a copy follows the pointer.
    <li
      ref={(element) => {
        setNodeRef(element);
        item.current = element;
      }}
      data-sortable-chip={id}
      // Translate only: a chip keeps its own width wherever it goes.
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn("max-w-full motion-reduce:!transition-none", isDragging && "opacity-40")}
    >
      {/* A label too long for the row ends in an ellipsis; the chip never grows past the row. */}
      <Badge variant="secondary" className="max-w-full">
        {draggable ? (
          // The label is the handle, so what follows it stays a plain click. It stays focusable
          // while a drag waits.
          <span
            ref={setActivatorNodeRef}
            {...attributes}
            {...listeners}
            aria-label={handleLabel}
            title={label}
            className="focus-visible:ring-ring/50 min-w-0 cursor-grab select-none truncate rounded-sm outline-none focus-visible:ring-[3px] active:cursor-grabbing"
          >
            {label}
          </span>
        ) : (
          <span title={label} className="min-w-0 truncate">
            {label}
          </span>
        )}
        {children}
      </Badge>
    </li>
  );
}

/** What follows the pointer during a drag: the chip's look only, out of focus and of the a11y tree. */
export function SortableChipCopy({ label, children }: { label: string; children?: ReactNode }) {
  return (
    // Shaped like the chip, so its shadow lifts it off any chip it passes over. The shadow fades
    // in on the lift and out over the drop animation, which marks the overlay as dropping.
    <div
      inert
      className="starting:shadow-none in-[.sortable-chip-dropping]:shadow-none in-[.sortable-chip-dropping]:duration-250 inline-flex max-w-full cursor-grabbing rounded-full shadow-md transition-shadow duration-150 motion-reduce:transition-none"
    >
      <Badge variant="secondary" className="max-w-full">
        <span className="min-w-0 truncate">{label}</span>
        {children}
      </Badge>
    </div>
  );
}
