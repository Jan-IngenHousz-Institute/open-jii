import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import type { WorkbookCell } from "@repo/api/domains/workbook/workbook-cells.schema";
import { zWorkbookCellArray } from "@repo/api/domains/workbook/workbook-cells.schema";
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
      Object.fromEntries(Object.entries(cell).filter(([k]) => !RUNTIME_FIELDS.has(k))),
    );

type Design = Pick<WorkbookVersionDto, "cells" | "metadata">;

export function sameWorkbookDesign(a: Design, b: Design) {
  return (
    isDeepStrictEqual(a.metadata, b.metadata) &&
    isDeepStrictEqual(designOf(a.cells), designOf(b.cells))
  );
}
