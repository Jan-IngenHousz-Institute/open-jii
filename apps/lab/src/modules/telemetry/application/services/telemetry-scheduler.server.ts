export function startTelemetryScheduler(job: () => Promise<unknown>, minutes = 10) {
  if (!Number.isFinite(minutes) || minutes < 0)
    throw new Error("SYNC_INTERVAL_MINUTES must be nonnegative");
  if (minutes === 0) return () => {};
  let active = false;
  const tick = async () => {
    if (active) return;
    active = true;
    try {
      await job();
    } catch {
      /* Keep the next tick alive. */
    } finally {
      active = false;
    }
  };
  void tick();
  const timer = setInterval(() => void tick(), minutes * 60000);
  timer.unref();
  return () => clearInterval(timer);
}
