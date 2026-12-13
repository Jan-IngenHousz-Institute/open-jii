// The window override is local to this invocation. Public RPCs never accept it.
export function syncWindowArgument(args: readonly string[]): 2 | 90 | undefined {
  if (args.length === 0) return undefined;
  if (args.length === 1 && args[0] === "--window-days=90") return 90;
  if (args.length === 1 && args[0] === "--window-days=2") return 2;
  throw new Error("Usage: sync:run [--window-days=90|--window-days=2]");
}

export function syncCommandSummary(
  run: { status: string; stats: Record<string, number> },
  mode: "databricks" | "fixtures",
) {
  const stats: Record<string, number> = {};
  for (const field of [
    "matched",
    "unregistered",
    "openedErrors",
    "resolvedErrors",
    "kitDrift",
    "dailyRows",
    "invalidIdentity",
    "invalidTimestamp",
    "windowDays",
    "sourceRefreshedAt",
    "sourceCutoff",
    "sourceWatermark",
    "sourceStaleAfterMinutes",
    "sourceStale",
  ]) {
    const value = run.stats[field];
    if (typeof value === "number" && Number.isFinite(value)) stats[field] = value;
  }
  return {
    mode,
    status: ["success", "skipped", "failed"].includes(run.status) ? run.status : "failed",
    stats,
  };
}
