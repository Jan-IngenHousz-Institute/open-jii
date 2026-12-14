import type { SensorFamily } from "../domains/protocol/protocol.schema.ts";
import type { WorkbookCell } from "../domains/workbook/workbook-cells.schema.ts";

export type WorkbookIssueLevel = "error" | "warning";

export type WorkbookIssueCode =
  | "missing-protocol"
  | "missing-macro"
  | "dangling-branch-source"
  | "dangling-branch-goto"
  | "dangling-branch-default"
  | "mixed-sensor-families"
  | "macro-without-input";

export interface WorkbookIssue {
  level: WorkbookIssueLevel;
  code: WorkbookIssueCode;
  path: (string | number)[];
  /** Cell the issue is anchored to; absent for workbook-wide issues. */
  cellId?: string;
  /** Display label for the offending cell, when it has one. */
  cellLabel?: string;
  /** Unresolved reference (entity id or target cell id). */
  ref?: string;
  /** Extra value for message interpolation (e.g. the family list). */
  detail?: string;
}

export interface WorkbookValidationContext {
  /** Report every broken field instead of grouping identical references per branch. */
  reportEachBranchField?: boolean;
  /** Referenced protocols by id with sensor family. A missing id means the protocol no longer exists. */
  protocols: Record<string, { family?: SensorFamily } | undefined>;
  /** Referenced macros by id. A missing id means the macro no longer exists. */
  macros: Record<string, unknown>;
}

export interface WorkbookValidationResult {
  issues: WorkbookIssue[];
  /** True when there are no blocking errors (warnings are allowed). */
  ok: boolean;
}

function cellLabelOf(cell: WorkbookCell): string | undefined {
  switch (cell.type) {
    case "protocol":
    case "macro":
      return cell.payload.name;
    case "question":
      return cell.name;
    default:
      return undefined;
  }
}

/**
 * Static, device-free structural checks for a workbook's cells. Catches the
 * breakages a shared-entity edit or a version upgrade can introduce: references
 * to cells/entities that no longer exist, more than one sensor family in a
 * single flow, and a macro with nothing upstream to run on. It intentionally
 * does NOT (and cannot) verify macro logic, protocol output shape, or device
 * behaviour, so a clean result is "no structural problems", not "guaranteed to
 * run".
 */
export function validateWorkbook(
  cells: WorkbookCell[],
  ctx: WorkbookValidationContext,
): WorkbookValidationResult {
  const issues: WorkbookIssue[] = [];
  const cellIds = new Set(cells.map((c) => c.id));
  const families = new Set<SensorFamily>();
  let sawMeasurement = false;

  for (const [index, cell] of cells.entries()) {
    if (cell.type === "protocol" || cell.type === "command") sawMeasurement = true;
    if (cell.type === "protocol") {
      const protocol = ctx.protocols[cell.payload.protocolId];
      if (!protocol) {
        issues.push({
          level: "error",
          code: "missing-protocol",
          path: ["cells", index, "payload", "protocolId"],
          cellId: cell.id,
          cellLabel: cellLabelOf(cell),
          ref: cell.payload.protocolId,
        });
      } else if (protocol.family) {
        families.add(protocol.family);
      }
    }

    if (cell.type === "macro") {
      if (!(cell.payload.macroId in ctx.macros)) {
        issues.push({
          level: "error",
          code: "missing-macro",
          path: ["cells", index, "payload", "macroId"],
          cellId: cell.id,
          cellLabel: cellLabelOf(cell),
          ref: cell.payload.macroId,
        });
      }
      if (!sawMeasurement) {
        issues.push({
          level: "warning",
          code: "macro-without-input",
          path: ["cells", index],
          cellId: cell.id,
          cellLabel: cellLabelOf(cell),
        });
      }
    }

    if (cell.type === "branch") {
      const missingSources = new Set<string>();
      const missingTargets = new Set<string>();
      for (const [pathIndex, path] of cell.paths.entries()) {
        for (const [conditionIndex, cond] of path.conditions.entries()) {
          if (
            cond.sourceCellId &&
            !cellIds.has(cond.sourceCellId) &&
            (ctx.reportEachBranchField || !missingSources.has(cond.sourceCellId))
          ) {
            missingSources.add(cond.sourceCellId);
            issues.push({
              level: "error",
              code: "dangling-branch-source",
              path: [
                "cells",
                index,
                "paths",
                pathIndex,
                "conditions",
                conditionIndex,
                "sourceCellId",
              ],
              cellId: cell.id,
              cellLabel: cellLabelOf(cell),
              ref: cond.sourceCellId,
            });
          }
        }
        if (
          path.gotoCellId &&
          !cellIds.has(path.gotoCellId) &&
          (ctx.reportEachBranchField || !missingTargets.has(path.gotoCellId))
        ) {
          missingTargets.add(path.gotoCellId);
          issues.push({
            level: "error",
            code: "dangling-branch-goto",
            path: ["cells", index, "paths", pathIndex, "gotoCellId"],
            cellId: cell.id,
            cellLabel: cellLabelOf(cell),
            ref: path.gotoCellId,
          });
        }
      }
      if (cell.defaultPathId && !cell.paths.some((path) => path.id === cell.defaultPathId)) {
        issues.push({
          level: "warning",
          code: "dangling-branch-default",
          path: ["cells", index, "defaultPathId"],
          cellId: cell.id,
          ref: cell.defaultPathId,
        });
      }
    }
  }

  if (families.size > 1) {
    issues.push({
      level: "warning",
      code: "mixed-sensor-families",
      path: ["cells"],
      detail: [...families].sort().join(", "),
    });
  }

  return { issues, ok: !issues.some((i) => i.level === "error") };
}
