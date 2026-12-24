const BADGE_MAX = 99;

/** Text for a count badge: nothing at zero, "99+" above 99. */
export function formatBadgeCount(count: number): string | undefined {
  if (count <= 0) return undefined;
  return count > BADGE_MAX ? `${BADGE_MAX}+` : String(count);
}
