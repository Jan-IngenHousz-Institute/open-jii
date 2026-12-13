import type { SeedHistoryEvent, SeedHistoryFilter } from "../models/history.ts";

export function groupSeedHistory(events: readonly SeedHistoryEvent[], filter: SeedHistoryFilter) {
  const groups: { event: SeedHistoryEvent; corrections: SeedHistoryEvent[] }[] = [];
  const byEntry = new Map<string, (typeof groups)[number]>();
  for (const event of [...events].sort((a, b) => a.sequence - b.sequence)) {
    // Only an earlier, visible original can become a parent. Missing parents and
    // malformed cycles remain standalone readable records instead of disappearing.
    const parent = event.correctsId ? byEntry.get(event.correctsId) : undefined;
    if (parent) {
      parent.corrections.push(event);
      byEntry.set(event.id, parent);
    } else {
      const group = { event, corrections: [] };
      groups.push(group);
      byEntry.set(event.id, group);
    }
  }
  return groups.filter(
    (group) =>
      filter === "all" ||
      [group.event, ...group.corrections].some((event) => event.category === filter),
  );
}
