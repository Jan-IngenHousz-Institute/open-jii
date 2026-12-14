"use client";

import { DndContext, DragOverlay, defaultDropAnimationSideEffects } from "@dnd-kit/core";
import type { DropAnimation } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import type { ReactNode } from "react";

import { usePrefersReducedMotion } from "@repo/ui/hooks/use-prefers-reduced-motion";

import { SortableChip, SortableChipCopy } from "./sortable-chip";
import { reflowStrategy, useChipReorder } from "./use-chip-reorder";

// dnd-kit's own drop, with one class added so the copy can fade its shadow out as it lands.
const dropAnimation: DropAnimation = {
  sideEffects: defaultDropAnimationSideEffects({
    styles: { active: { opacity: "0" } },
    className: { dragOverlay: "sortable-chip-dropping" },
  }),
};

interface TrailingState {
  /** The chip's place in the order shown, which changes while a drag runs. */
  index: number;
  /** True for the copy carried under the pointer, which must not be focusable or take refs. */
  copy: boolean;
  /** A chip is lifted: anything that acts on the order should wait until it is dropped. */
  reordering: boolean;
}

interface SortableChipListProps {
  ids: string[];
  /** Called once, with the whole new order and the order the drag began from, when a drop changed it. */
  onReorder: (order: string[], from: string[]) => void;
  /** Whether the chips can be reordered at all; a single chip never can. */
  reorderable: boolean;
  /** No drag starts while this is true, such as while the last change is saving. */
  waiting: boolean;
  label: (id: string) => string;
  /** The accessible name of a chip's drag handle. */
  handleLabel: (id: string) => string;
  /** What sits after the label inside each chip, such as a remove button. */
  trailing?: (id: string, state: TrailingState) => ReactNode;
  /** Items after the chips in the same row that are not reordered, such as an add button. */
  after?: (reordering: boolean) => ReactNode;
}

/** A wrapping row of chips that can be dragged into a new order by mouse, touch or keyboard. */
export function SortableChipList({
  ids,
  onReorder,
  reorderable,
  waiting,
  label,
  handleLabel,
  trailing,
  after,
}: SortableChipListProps) {
  const reorder = useChipReorder(ids, onReorder);
  const reordering = reorder.activeId !== null;
  const reduceMotion = usePrefersReducedMotion();
  const draggable = reorderable && ids.length > 1;

  return (
    // No edge auto-scroll: a chip held low in the window would otherwise carry the page away.
    <DndContext {...reorder.contextProps} autoScroll={false}>
      <ul ref={reorder.listRef} className="relative flex flex-wrap items-center gap-2">
        <SortableContext items={reorder.order} strategy={reflowStrategy}>
          {reorder.order.map((id, index) => (
            <SortableChip
              key={id}
              id={id}
              label={label(id)}
              handleLabel={handleLabel(id)}
              draggable={draggable}
              waiting={waiting}
            >
              {trailing?.(id, { index, copy: false, reordering })}
            </SortableChip>
          ))}
        </SortableContext>
        {after?.(reordering)}
      </ul>
      <DragOverlay dropAnimation={reduceMotion ? null : dropAnimation}>
        {reorder.activeId ? (
          <SortableChipCopy label={label(reorder.activeId)}>
            {trailing?.(reorder.activeId, { index: -1, copy: true, reordering })}
          </SortableChipCopy>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
