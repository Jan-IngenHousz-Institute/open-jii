import type { WorkbookCell } from "./workbook-cells.schema.ts";

// PostgreSQL returns lowercase UUIDs. Compare references without rewriting the saved design.
export function canonicalReference(cell: WorkbookCell): WorkbookCell {
  if (cell.type === "protocol")
    return {
      ...cell,
      payload: { ...cell.payload, protocolId: cell.payload.protocolId.toLowerCase() },
    };
  if (cell.type === "macro")
    return { ...cell, payload: { ...cell.payload, macroId: cell.payload.macroId.toLowerCase() } };
  return cell;
}

export function snapshotFor<T>(
  snapshots: Record<string, T> | undefined,
  id: string,
): T | undefined {
  if (!snapshots) return undefined;
  const key = id.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(snapshots, key)) return snapshots[key];
  // Older JSON can retain the original spelling of a reference.
  const legacy = Object.keys(snapshots).find((candidate) => candidate.toLowerCase() === key);
  return legacy === undefined ? undefined : snapshots[legacy];
}
