"use client";

import { lineDiff } from "@/lib/line-diff";
import type { DiffLine } from "@/lib/line-diff";
import { useMemo } from "react";

import { cn } from "@repo/ui/lib/utils";

interface CodeDiffProps {
  oldText: string;
  newText: string;
  /** How many unchanged lines stay around each change. All of them when left out. */
  contextLines?: number;
}

const linePrefix = { same: " ", add: "+", del: "-" } as const;

/** The lines near a change, with `null` in place of each longer stretch without one. */
function nearChanges(lines: DiffLine[], contextLines: number): (DiffLine | null)[] {
  const changed = lines.flatMap((line, at) => (line.type === "same" ? [] : [at]));
  let next = 0;
  let isCut = false;
  return lines.flatMap((line, at) => {
    while (next < changed.length && changed[next] < at) next++;
    const last = changed.at(next - 1);
    const isNear =
      (next > 0 && last !== undefined && at - last <= contextLines) ||
      (next < changed.length && changed[next] - at <= contextLines);
    if (isNear || contextLines === Infinity) {
      isCut = false;
      return [line];
    }
    if (isCut) return [];
    isCut = true;
    return [null];
  });
}

/** Compact red/green line diff of two text blocks. */
export function CodeDiff({ oldText, newText, contextLines = Infinity }: CodeDiffProps) {
  const lines = useMemo(
    () => nearChanges(lineDiff(oldText, newText), contextLines),
    [oldText, newText, contextLines],
  );

  return (
    <pre className="bg-muted max-h-64 overflow-auto rounded-md border p-2 text-[11px] leading-relaxed">
      {lines.map((line, i) =>
        line === null ? (
          <div key={i} aria-hidden className="text-muted-foreground px-1">
            ⋯
          </div>
        ) : (
          <div
            key={i}
            className={cn(
              "whitespace-pre-wrap break-words px-1",
              line.type === "add" && "bg-status-active/40 text-status-active-foreground",
              line.type === "del" && "bg-destructive/10 text-destructive",
              line.type === "same" && "text-muted-foreground",
            )}
          >
            <span className="select-none opacity-60">{linePrefix[line.type]} </span>
            {line.text || " "}
          </div>
        ),
      )}
    </pre>
  );
}
