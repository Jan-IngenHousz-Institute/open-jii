import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import type { WorkbookCell } from "@repo/api/domains/workbook/workbook-cells.schema";
import { zWorkbookCellArray } from "@repo/api/domains/workbook/workbook-cells.schema";
import { canonicalReference, snapshotFor } from "@repo/api/domains/workbook/workbook-reference";
import { zEntitySnapshots } from "@repo/api/domains/workbook/workbook-version.schema";
import { workbookVersions } from "@repo/database";

export const createWorkbookVersionSchema = createInsertSchema(workbookVersions)
  .omit({
    id: true,
    createdAt: true,
    updatedAt: true,
  })
  .extend({
    cells: zWorkbookCellArray,
    metadata: z.record(z.string(), z.unknown()).optional(),
    entitySnapshots: zEntitySnapshots.optional(),
  });

export const selectWorkbookVersionSchema = createSelectSchema(workbookVersions).extend({
  cells: zWorkbookCellArray,
  metadata: z.record(z.string(), z.unknown()),
  entitySnapshots: zEntitySnapshots,
});

export type CreateWorkbookVersionDto = z.infer<typeof createWorkbookVersionSchema>;
export type WorkbookVersionDto = z.infer<typeof selectWorkbookVersionSchema>;

/** Version identity only: which workbook it belongs to and which version it is. */
export interface WorkbookVersionRef {
  id: string;
  workbookId: string;
  version: number;
}

const RUNTIME_FIELDS = new Set([
  "isCollapsed",
  "isAnswered",
  "answer",
  "evaluatedPathId",
  "data",
  "executionTime",
  "messages",
]);

// Output cells are runtime artifacts produced by execution; they are not part
// of the workbook's design and must not register as "upgradable" drift.
const designOf = (cells: WorkbookCell[]) =>
  cells
    .filter((cell) => cell.type !== "output")
    .map((cell) =>
      Object.fromEntries(
        Object.entries(canonicalReference(cell)).filter(([k]) => !RUNTIME_FIELDS.has(k)),
      ),
    );

type Design = Pick<WorkbookVersionDto, "cells" | "metadata">;

export function sameWorkbookDesign(a: Design, b: Design) {
  return (
    isDeepStrictEqual(a.metadata, b.metadata) &&
    isDeepStrictEqual(designOf(a.cells), designOf(b.cells))
  );
}

export function workbookReferences(cells: WorkbookCell[]) {
  return {
    protocols: [
      ...new Set(
        cells.flatMap((c) => (c.type === "protocol" ? [c.payload.protocolId.toLowerCase()] : [])),
      ),
    ],
    macros: [
      ...new Set(
        cells.flatMap((c) => (c.type === "macro" ? [c.payload.macroId.toLowerCase()] : [])),
      ),
    ],
  };
}

// A deleted source can still run from an intact pin. Never copy it into a new version.
export function matchesSnapshot(
  refs: ReturnType<typeof workbookReferences>,
  live: WorkbookVersionDto["entitySnapshots"],
  pinned: WorkbookVersionDto["entitySnapshots"],
  purpose: "drift" | "reuse",
) {
  return (["protocols", "macros"] as const).every((kind) =>
    refs[kind].every((id) => {
      const snapshot = snapshotFor<{ code?: unknown; language?: string; family?: string } | null>(
        pinned[kind],
        id,
      );
      // Legacy publishers skipped dangling references. That gap is unchanged,
      // but it cannot supply a runnable snapshot for another attachment.
      if (snapshot === undefined) return purpose === "drift" && !Object.hasOwn(live[kind], id);
      if (snapshot?.code === undefined) return false;
      if (!Object.hasOwn(live[kind], id)) return true;
      // Older versions only captured code. Compare execution metadata when pinned.
      const current = live[kind][id];
      return (
        isDeepStrictEqual(current.code, snapshot.code) &&
        (kind === "macros"
          ? snapshot.language === undefined || snapshot.language === live.macros[id].language
          : snapshot.family === undefined || snapshot.family === live.protocols[id].family)
      );
    }),
  );
}
