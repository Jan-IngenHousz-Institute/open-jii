"use client";

import { GripVertical } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactNode } from "react";

import { cn } from "@repo/ui/lib/utils";

interface LayoutPreferences {
  prefix: string;
  persistent: boolean;
  memory: Map<string, number | undefined>;
}

export const LayoutScope = createContext<LayoutPreferences | null>(null);

// The fallback belongs to the mounted workbook, so a hidden panel can restore
// its size even if local storage is unavailable or the workbook has no ID yet.
export function useLayoutPreferences(key: string | null) {
  return useMemo<LayoutPreferences>(
    () => ({ prefix: key ?? "", persistent: !!key, memory: new Map() }),
    [key],
  );
}

export function LayoutSection({ id, children }: { id: string; children: ReactNode }) {
  const parent = useContext(LayoutScope);
  const scope = useMemo(
    () => parent && { ...parent, prefix: parent.prefix + ":" + id },
    [parent, id],
  );
  return <LayoutScope.Provider value={scope}>{children}</LayoutScope.Provider>;
}

function readSize(scope: LayoutPreferences | null, id: string) {
  if (!scope) return;
  const key = scope.prefix + ":" + id;
  if (!scope.persistent || scope.memory.has(key)) return scope.memory.get(key);
  try {
    const value = localStorage.getItem(key);
    return value && Number.isFinite(Number(value)) ? Number(value) : undefined;
  } catch {
    return undefined;
  }
}

function storeSize(scope: LayoutPreferences | null, id: string, value?: number) {
  if (!scope) return;
  const key = scope.prefix + ":" + id;
  if (scope.persistent) {
    try {
      if (value === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, String(value));
      scope.memory.delete(key);
      return;
    } catch {
      // A blocked write must also override any older value we can still read.
    }
  }
  scope.memory.set(key, value);
}

const flagChanged = "openjii:workbook-layout-change";

function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(flagChanged, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(flagChanged, listener);
  };
}

export function useLayoutFlag(scope: LayoutPreferences | null, id: string) {
  const stored = useSyncExternalStore(
    subscribe,
    () => readSize(scope, id) === 1,
    () => false,
  );
  const [standalone, setStandalone] = useState(false);
  const toggle = useCallback(() => {
    if (!scope) return setStandalone((value) => !value);
    storeSize(scope, id, stored ? 0 : 1);
    // Browsers send storage events only to other tabs.
    window.dispatchEvent(new Event(flagChanged));
  }, [scope, id, stored]);
  return [scope ? stored : standalone, toggle] as const;
}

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

  useLayoutEffect(() => {
    const handle = ref.current;
    const container = handle?.parentElement;
    const pane = side === "before" ? handle?.previousElementSibling : handle?.nextElementSibling;
    if (!container || !pane) return;
    const direction = side === "before" ? 1 : -1;
    const clamp = (n: number) => Math.round(Math.max(min, Math.min(max, n)));
    const size = () => {
      const box = pane.getBoundingClientRect();
      return horizontal ? box.width : box.height;
    };
    const report = () => handle.setAttribute("aria-valuenow", String(clamp(size())));
    const apply = (value?: number) => {
      if (value === undefined) container.style.removeProperty(variable);
      else container.style.setProperty(variable, clamp(value) + "px");
    };
    const commit = (value?: number) => {
      apply(value);
      storeSize(scope, storageId, value === undefined ? undefined : clamp(value));
      report();
    };

    apply(readSize(scope, storageId));
    report();
    const observer = new ResizeObserver(report);
    observer.observe(pane);
    const position = (event: PointerEvent) => (horizontal ? event.clientX : event.clientY);
    let drag: { id: number; start: number; initial: number; current: number } | undefined;
    handle.onpointerdown = (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      handle.focus({ preventScroll: true });
      handle.setPointerCapture(event.pointerId);
      const initial = size();
      drag = { id: event.pointerId, start: position(event), initial, current: initial };
    };
    handle.onpointermove = (event) => {
      if (drag?.id !== event.pointerId) return;
      drag.current = drag.initial + direction * (position(event) - drag.start);
      apply(drag.current);
    };
    handle.onlostpointercapture = () => {
      if (drag && drag.current !== drag.initial) commit(drag.current);
      drag = undefined;
    };
    handle.ondblclick = () => commit();
    handle.onkeydown = (event) => {
      const step = event.shiftKey ? 80 : 16;
      if (event.key === "Enter") commit();
      else if (event.key === "Home") commit(min);
      else if (event.key === "End") commit(max);
      else if (event.key === (horizontal ? "ArrowLeft" : "ArrowUp"))
        commit(size() - direction * step);
      else if (event.key === (horizontal ? "ArrowRight" : "ArrowDown"))
        commit(size() + direction * step);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    return () => {
      observer.disconnect();
      handle.onpointerdown = handle.onpointermove = handle.onlostpointercapture = null;
      handle.ondblclick = handle.onkeydown = null;
      container.style.removeProperty(variable);
    };
  }, [horizontal, scope, storageId, min, max, side, variable]);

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
