"use client";

import { GripVertical } from "lucide-react";
import { useCallback, useContext, useLayoutEffect, useRef } from "react";

import { cn } from "@repo/ui/lib/utils";

import { LayoutScope, readSize, storeSize } from "./layout-preferences";

interface ResizeHandleProps {
  label: string;
  variable: `--${string}`;
  axis?: "x" | "y";
  side?: "before" | "after";
  min: number;
  max: number;
  className?: string;
  storageId?: string;
}

// The handle sizes its adjacent pane via a CSS variable on their common parent.
// Avoid rerendering CodeMirror and Plotly on each pointer event.
export function ResizeHandle({
  label,
  variable,
  min,
  max,
  axis = "y",
  side = "before",
  className,
  storageId = variable,
}: ResizeHandleProps) {
  const ref = useRef<HTMLDivElement>(null);
  const scope = useContext(LayoutScope);
  const horizontal = axis === "x";

  const direction = side === "before" ? 1 : -1;
  const drag = useRef<{ id: number; start: number; initial: number; current: number } | null>(null);
  const position = horizontal ? "clientX" : "clientY";
  const dimension = horizontal ? "width" : "height";
  const sibling = side === "before" ? "previousElementSibling" : "nextElementSibling";
  const clamp = useCallback((n: number) => Math.round(Math.max(min, Math.min(max, n))), [min, max]);

  useLayoutEffect(() => {
    const handle = ref.current;
    const container = handle?.parentElement;
    const pane = handle?.[sibling];
    if (!container || !pane) return;
    const saved = readSize(scope, storageId);
    if (saved !== undefined) container.style.setProperty(variable, clamp(saved) + "px");

    const report = () => {
      handle.setAttribute("aria-valuenow", String(clamp(pane.getBoundingClientRect()[dimension])));
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(pane);
    return () => {
      observer.disconnect();
      drag.current = null;
      container.style.removeProperty(variable);
    };
  }, [scope, storageId, variable, dimension, sibling, clamp]);

  function commit(value?: number) {
    const container = ref.current?.parentElement;
    if (!container) return;
    const size = value === undefined ? undefined : clamp(value);
    if (size === undefined) container.style.removeProperty(variable);
    else container.style.setProperty(variable, size + "px");
    storeSize(scope, storageId, size);
  }

  return (
    <div
      ref={ref}
      tabIndex={0}
      role="separator"
      aria-label={label}
      title={label}
      aria-orientation={horizontal ? "vertical" : "horizontal"}
      aria-valuemin={min}
      aria-valuemax={max}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const handle = event.currentTarget;
        const initial = handle[sibling]?.getBoundingClientRect()[dimension];
        if (initial === undefined) return;
        event.preventDefault();
        handle.focus({ preventScroll: true });
        handle.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, start: event[position], initial, current: initial };
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (active?.id !== event.pointerId) return;
        active.current = clamp(active.initial + direction * (event[position] - active.start));
        event.currentTarget.parentElement?.style.setProperty(variable, active.current + "px");
      }}
      onLostPointerCapture={(event) => {
        const active = drag.current;
        if (active?.id !== event.pointerId) return;
        if (active.current !== active.initial) commit(active.current);
        drag.current = null;
      }}
      onDoubleClick={() => commit()}
      onKeyDown={(event) => {
        const step = direction * (event.shiftKey ? 80 : 16);
        const size = event.currentTarget[sibling]?.getBoundingClientRect()[dimension];
        if (size === undefined) return;
        if (event.key === "Enter") commit();
        else if (event.key === "Home") commit(min);
        else if (event.key === "End") commit(max);
        else if (event.key === (horizontal ? "ArrowLeft" : "ArrowUp")) commit(size - step);
        else if (event.key === (horizontal ? "ArrowRight" : "ArrowDown")) commit(size + step);
        else return;
        event.preventDefault();
        event.stopPropagation();
      }}
      className={cn(
        "text-muted-foreground hover:bg-accent hover:text-primary focus-visible:ring-ring flex shrink-0 touch-none select-none items-center justify-center self-stretch rounded focus-visible:ring-2",
        horizontal ? "w-4 cursor-col-resize" : "h-4 cursor-row-resize",
        className,
      )}
    >
      <GripVertical className={cn("size-4", !horizontal && "rotate-90")} />
    </div>
  );
}
