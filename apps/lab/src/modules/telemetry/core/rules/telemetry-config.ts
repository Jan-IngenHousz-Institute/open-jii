export function telemetryAvailability(environment: Record<string, string | undefined>) {
  return environment.TELEMETRY_SOURCE === "disabled"
    ? {
        enabled: false,
        message: "Telemetry is not configured for this trial.",
      }
    : { enabled: true, message: null };
}

export type FleetScope = "prod" | "dev" | "combined";
export function fleetScope(environment: Record<string, string | undefined>): FleetScope {
  const scope = environment.TELEMETRY_FLEET_SCOPE ?? "prod";
  if (scope !== "prod" && scope !== "dev" && scope !== "combined")
    throw new Error("TELEMETRY_FLEET_SCOPE must be prod, dev or combined");
  return scope;
}

export function fleetStaleMinutes(environment: Record<string, string | undefined>) {
  if (environment.TELEMETRY_FLEET_STALE_MINUTES === undefined) return undefined;
  const minutes = Number(environment.TELEMETRY_FLEET_STALE_MINUTES);
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 10080)
    throw new Error("TELEMETRY_FLEET_STALE_MINUTES must be above zero and at most 10080");
  return minutes;
}
