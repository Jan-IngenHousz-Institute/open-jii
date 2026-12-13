import { useEffect, useState } from "react";
export function FleetFreshness({ stats, now }: { stats?: Record<string, number>; now?: number }) {
  const [clock, setClock] = useState<number | null>(now ?? null);
  useEffect(() => {
    if (now !== undefined) {
      setClock(now);
      return;
    }
    const update = () => setClock(Date.now());
    update();
    const timer = setInterval(update, 15000);
    return () => clearInterval(timer);
  }, [now]);
  if (!stats || stats.sourceRefreshedAt === undefined) return null;
  // SSR and the first hydration render share the saved state; age is checked after mount.
  const stale =
    stats.sourceStale === 1 ||
    (clock !== null && clock - stats.sourceRefreshedAt > stats.sourceStaleAfterMinutes * 60000);
  const utc = (time: number) => new Date(time).toISOString().slice(0, 19).replace("T", " ");
  return (
    <p
      role={stale ? "alert" : "status"}
      className={stale ? "text-destructive" : "text-sm text-muted-foreground"}
    >
      {stale
        ? "Fleet source stale. Recorded activity is retained; this is not evidence of no activity. Last completed refresh "
        : "Fleet source refreshed "}
      {utc(stats.sourceRefreshedAt)} UTC.
      {stats.sourceCutoff !== undefined && ` Source cutoff ${utc(stats.sourceCutoff)} UTC.`}
      {stats.sourceWatermark !== undefined &&
        ` Source watermark ${utc(stats.sourceWatermark)} UTC.`}
    </p>
  );
}
