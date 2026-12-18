"use client";

import { Columns2, Maximize, Minimize, PanelsTopLeft, Square } from "lucide-react";
import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { cn } from "@repo/ui/lib/utils";

import { LayoutSection } from "./layout-preferences";
import { ResizeHandle } from "./resize-handle";

export const OutlineContext = createContext<{ collapsed: boolean; toggle: () => void } | null>(
  null,
);
// Set while Run all is in progress for someone who may stop it. Fullscreen
// makes the workbook header inert, so the block offers its own Stop.
export const WorkbookRunContext = createContext<{ stop: () => void } | null>(null);
type View = "workbook" | "source" | "both" | "output";

const BlockContext = createContext<{
  view: View;
  change: (view: View, button?: HTMLElement) => void;
  hasOutput: boolean;
  openedFromOutput: boolean;
} | null>(null);

export function useBlockView() {
  return useContext(BlockContext)?.view ?? "workbook";
}

// Enlarging an output keeps its current tab. Opening the result from a
// source cell gets its own tab selection, shared by both fullscreen layouts.
export function usePairedTabs() {
  const block = useContext(BlockContext);
  return !block?.openedFromOutput && (block?.view === "both" || block?.view === "output");
}

export function BlockActions({ output = false }: { output?: boolean }) {
  const block = useContext(BlockContext);
  const outline = useContext(OutlineContext);
  const run = useContext(WorkbookRunContext);
  const { t } = useTranslation("workbook");
  const { t: tIot } = useTranslation("iot");
  if (!block) return null;
  const { view, change, hasOutput } = block;
  const full = view !== "workbook";
  const paired = view === "both";
  const expand = output && paired;
  // One toolbar per fullscreen view carries Exit, and Stop beside it.
  const exit = full && (output ? view === "output" : view !== "output");
  const label = t(full && !expand ? "layout.exit" : "layout.fullscreen");
  const widthLabel = t(outline?.collapsed ? "layout.restore" : "layout.widen");
  return (
    <>
      {!full && outline && (
        <Button
          type="button"
          className="hidden h-7 gap-1 px-2 text-xs xl:inline-flex"
          variant="outline"
          title={widthLabel}
          aria-label={widthLabel}
          onClick={outline.toggle}
        >
          <Columns2 className="size-3.5" />
          <span className="hidden 2xl:inline">{widthLabel}</span>
        </Button>
      )}
      {hasOutput && !output && (
        <Button
          type="button"
          variant="outline"
          className="h-7 gap-1 px-2 text-xs"
          title={t(paired ? "layout.hideOutput" : "layout.showOutput")}
          aria-label={t(paired ? "layout.hideOutput" : "layout.showOutput")}
          onClick={(e) => change(paired ? "source" : "both", e.currentTarget)}
        >
          <PanelsTopLeft className="size-3.5" />
          <span className="hidden sm:inline">
            {t(paired ? "layout.hideOutput" : "layout.showOutput")}
          </span>
        </Button>
      )}
      {output && view === "output" && hasOutput && (
        <Button type="button" variant="outline" size="sm" onClick={() => change("both")}>
          {t("layout.both")}
        </Button>
      )}
      {exit && run && (
        <Button
          type="button"
          variant="destructive"
          className="h-7 gap-1 px-2 text-xs"
          onClick={run.stop}
        >
          <Square className="size-3.5 fill-current" />
          {tIot("iot.workbookBar.stop")}
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        title={label}
        aria-label={label}
        data-block-exit={exit || undefined}
        onClick={(e) =>
          change(full && !expand ? "workbook" : output ? "output" : "source", e.currentTarget)
        }
      >
        {full && !expand ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
      </Button>
    </>
  );
}

// Keep the dialog in place so CodeMirror and Plotly retain their state.
// The returned cleanup restores the workbook and global shortcuts on exit.
function isolateBlock(node: HTMLElement, exit: () => void) {
  const siblings: HTMLElement[] = [];
  function isolate(element: Node) {
    if (!(element instanceof HTMLElement) || element.inert || element.contains(node)) return;
    // Radix puts the toast viewport inside a region. Keep announcements and
    // toast actions available while the rest of the workbook is inactive.
    if (element.matches("[aria-live]") || element.querySelector("[data-toast-viewport]")) return;
    siblings.push(element);
    element.inert = true;
  }
  const observer = new MutationObserver((changes) => {
    for (const change of changes) change.addedNodes.forEach(isolate);
  });
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    if (parent === document.body) break;
    Array.from(parent.children).forEach(isolate);
    // A long workbook progressively mounts sibling cells while the view is open.
    // Watch direct children only, leaving portal layers on document.body alone.
    observer.observe(parent, { childList: true });
  }
  const overflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  // A click on a plot can move focus to body, outside the dialog.
  document.body.dataset.shortcutsBlocked = "";
  const onEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
    // Portaled menus and dialogs handle their own Escape first.
    if (event.target !== document.body && !node.contains(event.target as Node)) return;
    event.preventDefault();
    event.stopPropagation();
    exit();
  };
  document.addEventListener("keydown", onEscape);
  return () => {
    document.removeEventListener("keydown", onEscape);
    observer.disconnect();
    siblings.forEach((el) => {
      el.inert = false;
    });
    document.body.style.overflow = overflow;
    delete document.body.dataset.shortcutsBlocked;
  };
}

interface BlockLayoutProps {
  id: string;
  source: ReactNode;
  output?: ReactNode;
  outputOnly: boolean;
}

export function BlockLayout({ id, source, output, outputOnly }: BlockLayoutProps) {
  const { t } = useTranslation("workbook");
  const [openedFromOutput, setOpenedFromOutput] = useState(false);
  const [selected, setSelected] = useState<View>("workbook");
  const view =
    !output && !outputOnly && (selected === "both" || selected === "output") ? "source" : selected;
  const full = view !== "workbook";
  const both = view === "both";
  const root = useRef<HTMLDivElement>(null);

  const trigger = useRef<HTMLElement | null>(null);
  const [placeholderHeight, setPlaceholderHeight] = useState(0);
  function change(next: View, button?: HTMLElement) {
    if (!full) {
      setOpenedFromOutput(next === "output");
      trigger.current = button ?? null;
      setPlaceholderHeight(root.current?.offsetHeight ?? 0);
    }
    setSelected(next);
  }
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || !full) return;
    return isolateBlock(node, () => setSelected("workbook"));
  }, [full]);
  useLayoutEffect(() => {
    if (full)
      root.current?.querySelector<HTMLElement>("[data-block-exit]")?.focus({ preventScroll: true });
    else {
      trigger.current?.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [full, view]);

  return (
    <LayoutSection id={id}>
      <BlockContext.Provider value={{ view, change, hasOutput: !!output, openedFromOutput }}>
        {/* Keep the workbook's scroll position when the block leaves normal flow. */}
        {full && <div aria-hidden style={{ height: placeholderHeight }} />}
        <div
          ref={root}
          data-focused={full || undefined}
          role={full ? "dialog" : undefined}
          aria-modal={full || undefined}
          aria-label={full ? t("layout.fullscreen") : undefined}
          className={cn(
            "group/block",
            full &&
              "bg-background fixed inset-0 z-50 flex flex-col overflow-auto overscroll-contain p-2 sm:p-4",
          )}
        >
          <div
            hidden={view === "output" && !outputOnly}
            className={cn(
              both && "min-h-0 shrink-0 overflow-auto [container-type:size]",
              full && !both && "flex-1",
            )}
            style={
              both
                ? { height: "clamp(170px,var(--source-height,40dvh),max(180px, 100dvh - 320px))" }
                : undefined
            }
          >
            {source}
          </div>
          {both && (
            <ResizeHandle
              variable="--source-height"
              label={t("layout.codeOutput")}
              min={170}
              max={1200}
            />
          )}
          {output && (
            <div
              hidden={view === "source"}
              className={cn(full && "min-h-0 flex-1 overflow-auto [container-type:size]")}
            >
              {output}
            </div>
          )}
        </div>
      </BlockContext.Provider>
    </LayoutSection>
  );
}
