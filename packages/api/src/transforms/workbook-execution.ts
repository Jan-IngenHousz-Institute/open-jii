import type { OutputCell, WorkbookCell } from "../domains/workbook/workbook-cells.schema.ts";

export function findPrecedingOutput(cells: WorkbookCell[], beforeIndex: number): OutputCell | null {
  for (let i = beforeIndex - 1; i >= 0; i--) {
    const c = cells[i];
    if (c.type === "output" && (c.data != null || (c.deviceResults?.length ?? 0) > 0)) {
      return c;
    }
  }
  return null;
}

// Replaces any previous output produced by the same source cell.
export function insertOutputAfterCell(
  currentCells: WorkbookCell[],
  sourceCellId: string,
  outputCell: OutputCell,
): WorkbookCell[] {
  const filtered = currentCells.filter(
    (c) => !(c.type === "output" && c.producedBy === sourceCellId),
  );
  const idx = filtered.findIndex((c) => c.id === sourceCellId);
  const updated = [...filtered];
  updated.splice(idx + 1, 0, outputCell);
  return updated;
}

// Normalises any non-object device response into the output cell's data shape.
export function toOutputData(data: unknown): Record<string, unknown> {
  if (data !== null && typeof data === "object" && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return { response: data };
}

// Returns the jump index into `currentCells`, or -1 if no jump.
export function resolveBranchJump(branchCellId: string, currentCells: WorkbookCell[]): number {
  const branch = currentCells.find((c) => c.id === branchCellId);
  if (branch?.type !== "branch" || !branch.evaluatedPathId) return -1;
  const matchedPath = branch.paths.find((p) => p.id === branch.evaluatedPathId);
  if (!matchedPath?.gotoCellId) return -1;
  return currentCells.findIndex((c) => c.id === matchedPath.gotoCellId);
}

export function nextRunnableCellIndex(
  cells: WorkbookCell[],
  start: number,
  branchCellId?: string,
): number {
  const jump = branchCellId ? resolveBranchJump(branchCellId, cells) : -1;
  let index = jump === -1 ? start : jump;
  while (
    index < cells.length &&
    (cells[index].type === "output" || cells[index].type === "markdown")
  ) {
    index++;
  }
  return index;
}
