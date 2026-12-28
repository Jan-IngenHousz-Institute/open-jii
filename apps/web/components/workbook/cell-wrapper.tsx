"use client";

import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Play,
  Trash2,
  XCircle,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { Button } from "@repo/ui/components/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@repo/ui/components/tooltip";
import { cn } from "@repo/ui/lib/utils";

import { BlockActions, useBlockView } from "./block-layout";

type ExecutionStatus = "idle" | "running" | "completed" | "error";

function formatElapsed(ms: number): string {
  if (ms < 1000) return `${Math.round(ms / 100) * 100}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms / 1000)}s`;
}

/**
 * Live counter rendered next to the spinner while a cell is executing.
 * Resets to zero on each fresh "running" transition; unmounts when the cell
 * is no longer running so it doesn't tick when it shouldn't.
 */
function RunTimer() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = setInterval(() => setElapsed(Date.now() - start), 100);
    return () => clearInterval(id);
  }, []);
  return (
    <span
      className="text-status-published-foreground text-[11px] tabular-nums"
      data-testid="run-timer"
    >
      {formatElapsed(elapsed)}
    </span>
  );
}

interface CellWrapperProps {
  icon: ReactNode;
  label: ReactNode;
  // Used as the Run button aria-label when `label` is not a string.
  labelText?: string;
  accentColor: string;
  isCollapsed?: boolean;
  onToggleCollapse?: (collapsed: boolean) => void;
  onDelete?: () => void;
  onRun?: () => void;
  runDisabledReason?: string;
  headerBadges?: ReactNode;
  headerActions?: ReactNode;
  layoutActions?: ReactNode;
  forceActionsVisible?: boolean;
  deleteIcon?: ReactNode;
  deleteLabel?: string;
  collapseLabel?: string;
  expandLabel?: string;
  children: ReactNode;
  className?: string;
  executionStatus?: ExecutionStatus;
  executionError?: string;
  readOnly?: boolean;
}

export function CellWrapper({
  icon,
  label,
  labelText,
  accentColor,
  isCollapsed = false,
  onToggleCollapse,
  onDelete,
  onRun,
  runDisabledReason,
  headerBadges,
  headerActions,
  layoutActions,
  forceActionsVisible = false,
  deleteIcon,
  deleteLabel,
  collapseLabel,
  expandLabel,
  children,
  className,
  executionStatus,
  executionError,
  readOnly = false,
}: CellWrapperProps) {
  const [localCollapsed, setLocalCollapsed] = useState(isCollapsed);
  // Non-creators cannot persist collapse state (the update is rejected by the
  // backend), so a cell whose host stores it stays open for them. One that keeps
  // the state here folds for anyone, which is how a read-only document is read.
  const isPersisted = onToggleCollapse !== undefined;
  const focused = useBlockView() !== "workbook";
  const canFold = !focused && (!readOnly || !isPersisted);
  const collapsed = !canFold ? false : isPersisted ? isCollapsed : localCollapsed;

  const handleToggle = () => {
    if (!canFold) return;
    if (onToggleCollapse) {
      onToggleCollapse(!collapsed);
    } else {
      setLocalCollapsed(!localCollapsed);
    }
  };

  return (
    <Collapsible open={!collapsed} onOpenChange={() => handleToggle()}>
      <div
        className={cn(
          "bg-card text-card-foreground group relative z-10 overflow-hidden rounded-[10px]",
          className,
        )}
      >
        <div
          className="absolute left-0 top-0 h-full"
          style={{ width: 4, background: accentColor }}
        />

        <div
          className={`flex flex-wrap items-center gap-2 border-r border-t px-4 py-2 ${collapsed ? "rounded-lg border-b" : "rounded-t-lg"}`}
          style={{
            backgroundColor: `color-mix(in srgb, ${accentColor} 4%, transparent)`,
            borderColor: "var(--border)",
          }}
        >
          {canFold && (
            <CollapsibleTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0"
                aria-label={
                  collapsed ? (expandLabel ?? "Expand cell") : (collapseLabel ?? "Collapse cell")
                }
              >
                {collapsed ? (
                  <ChevronRight className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </Button>
            </CollapsibleTrigger>
          )}

          <div
            className="flex min-w-0 items-center gap-2 rounded px-1 py-0.5"
            style={{
              backgroundColor: `color-mix(in srgb, ${accentColor} 10%, transparent)`,
              border: `1px solid color-mix(in srgb, ${accentColor} 25%, transparent)`,
            }}
          >
            <span className="shrink-0" style={{ color: accentColor }}>
              {icon}
            </span>
            {label && (
              <span
                className="min-w-0 truncate font-bold"
                // The accent alone is too light for text on its own tint in light mode.
                style={{
                  color: `color-mix(in srgb, ${accentColor} 80%, var(--foreground))`,
                  fontSize: "15px",
                }}
                title={typeof label === "string" ? label : labelText}
              >
                {label}
              </span>
            )}
          </div>

          {headerBadges && <div className="flex shrink-0 items-center">{headerBadges}</div>}

          <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
            <div
              className={
                forceActionsVisible
                  ? "flex items-center gap-1 opacity-100"
                  : "flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100"
              }
            >
              {!readOnly && headerActions}

              {!readOnly && onDelete && (
                <TooltipProvider delayDuration={200}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground hover:text-destructive h-7 w-7 p-0"
                        onClick={onDelete}
                        aria-label={deleteLabel ?? "Delete cell"}
                      >
                        {deleteIcon ?? <Trash2 className="h-3.5 w-3.5" />}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{deleteLabel ?? "Delete cell"}</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              )}
            </div>

            {layoutActions}
            <BlockActions />
            {executionStatus === "running" && (
              <div className="flex items-center gap-1.5">
                <Loader2 className="text-status-published-foreground h-3.5 w-3.5 animate-spin" />
                <RunTimer />
              </div>
            )}
            {executionStatus === "completed" && (
              <div className="flex w-5 items-center justify-center">
                <CheckCircle2 className="text-status-active-foreground h-3.5 w-3.5" />
              </div>
            )}
            {executionStatus === "error" && (
              <div className="flex w-5 items-center justify-center">
                <TooltipProvider delayDuration={200}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <XCircle className="text-destructive h-3.5 w-3.5" />
                    </TooltipTrigger>
                    {executionError && (
                      <TooltipContent className="max-w-64 text-xs">{executionError}</TooltipContent>
                    )}
                  </Tooltip>
                </TooltipProvider>
              </div>
            )}

            {!readOnly && onRun && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0"
                style={{ color: accentColor }}
                disabled={!!runDisabledReason}
                title={runDisabledReason}
                onClick={onRun}
                aria-label={`Run ${labelText ?? (typeof label === "string" ? label : "")}`}
              >
                <Play className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>

        <CollapsibleContent>
          <div className="px-4">
            <div className="bg-border h-px w-full rounded" />
          </div>
          <div
            className="rounded-b-lg border-b border-r px-4 py-2"
            style={{
              backgroundColor: `color-mix(in srgb, ${accentColor} 2.5%, transparent)`,
              borderColor: "var(--border)",
            }}
          >
            {children}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
