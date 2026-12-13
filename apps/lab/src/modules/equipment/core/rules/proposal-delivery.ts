/** One projection for the private queue and detail, including kit-only lines. */
interface Line {
  id: string;
  siteId: string;
  typeId: string | null;
  itemKind: string;
  countRole: string;
  requestId: string | null;
  adminAdded: boolean;
  requestedQuantity: number;
  approvedQuantity: number | null;
  handedOverAt: Date | null;
}
interface Custody {
  assetId: string;
  typeId: string;
  requestId: string | null;
  status: string;
}
export function proposalLineDelivery<T extends Line>(lines: T[], custody: Custody[]) {
  const delivered = new Map<string, number>();
  const historical = custody.filter((row) => ["active", "ended"].includes(row.status));
  for (const line of lines) {
    delivered.set(
      line.id,
      line.itemKind === "consumable"
        ? line.handedOverAt
          ? (line.approvedQuantity ?? 0)
          : 0
        : line.requestId
          ? new Set(
              historical
                .filter((row) => row.requestId === line.requestId && row.typeId === line.typeId)
                .map((row) => row.assetId),
            ).size
          : 0,
    );
  }
  const kitGroups = new Map<string, T[]>();
  for (const line of lines.filter((line) => line.countRole === "ambit")) {
    const key = `${line.siteId}:${line.typeId}`;
    const group = kitGroups.get(key) ?? [];
    group.push(line);
    kitGroups.set(key, group);
  }
  for (const group of kitGroups.values()) {
    const first = group[0];
    const requestIds = new Set(
      lines
        .filter((line) => line.siteId === first.siteId && line.requestId)
        .map((line) => line.requestId),
    );
    let remaining = new Set(
      historical
        .filter((row) => row.typeId === first.typeId && requestIds.has(row.requestId))
        .map((row) => row.assetId),
    ).size;
    // A carried child counts once, even when the team supplied a supplemental line.
    const ordered = [...group].sort(
      (a, b) => Number(a.adminAdded) - Number(b.adminAdded) || a.id.localeCompare(b.id),
    );
    for (const line of ordered) {
      const count = Math.min(remaining, line.approvedQuantity ?? line.requestedQuantity);
      delivered.set(line.id, count);
      remaining -= count;
    }
    // Preserve visible oversupply rather than hiding extra checked-out units.
    const last = ordered.at(-1);
    if (last && remaining) delivered.set(last.id, (delivered.get(last.id) ?? 0) + remaining);
  }
  return lines.map((line) => ({
    ...line,
    delivered: delivered.get(line.id) ?? 0,
  }));
}
