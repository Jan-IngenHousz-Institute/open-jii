import { aggregateTelemetryMeasurements, normalizeTelemetryRows } from "./reference.ts";

// Synthetic producer-shaped compatibility batch. Scope/window aggregates are built
// independently from the frozen Equipment oracle, before acquisition deduplication.
export function fleetFixture(rows: Record<string, unknown>[], now: Date) {
  const all = normalizeTelemetryRows(rows, now).observations;
  const windowStart = new Date(now);
  windowStart.setUTCHours(0, 0, 0, 0);
  windowStart.setUTCDate(windowStart.getUTCDate() - 90);
  const metadata = {
    contract_version: 1,
    refresh_id: "synthetic-refresh",
    refreshed_at: now.toISOString(),
    window_start: windowStart.toISOString().slice(0, 10),
  };
  const keys = [...new Set(all.map((o) => `${o.kind}:${o.canonicalId}`))];
  const devices = keys.map((key) => {
    const observations = all.filter((o) => `${o.kind}:${o.canonicalId}` === key);
    return {
      ...metadata,
      kind: observations[0].kind,
      canonical_id: observations[0].canonicalId,
      observations: observations.map((o, ordinal) => ({
        ordinal,
        catalog: o.catalog,
        observed_at: o.observedAt,
        last_seen_at: o.lastSeenAt,
        sample_name: o.sampleName ?? null,
        firmware: o.firmware ?? null,
        firmware_observed_at: o.firmwareObservedAt ?? null,
        last_user_id: o.lastUserId ?? null,
        latitude: o.latitude ?? null,
        longitude: o.longitude ?? null,
        health: o.health
          ? {
              input_present: o.health.inputPresent ?? null,
              battery_v: o.health.batteryV ?? null,
              sd_io_lost: o.health.sdIoLost ?? null,
              storage_blocked: o.health.storageBlocked ?? null,
              publish_refused: o.health.publishRefused ?? null,
              clock_suspect: o.health.clockSuspect ?? null,
            }
          : null,
        health_observed_at: o.healthObservedAt ?? null,
        attached_sensor_ids: o.attachedSensorIds ?? null,
        attachments_observed_at: o.attachmentsObservedAt ?? null,
        quality_fault: o.qualityFault ?? null,
        quality_observed_at: o.qualityObservedAt ?? null,
        discovery_only: o.discoveryOnly ?? null,
      })),
      scope_facts: [] as {
        catalog_scope: string;
        window_days: number;
        first_seen_at: string;
        last_observed_at: string;
      }[],
    };
  });
  const daily = new Map<
    string,
    {
      kind: string;
      canonical_id: string;
      day: string;
      contract_version: number;
      refresh_id: string;
      refreshed_at: string;
      window_start: string;
      scope_counts: {
        catalog_scope: string;
        window_days: number;
        samples: number;
        counts_by_catalog: { catalog: string; samples: number }[];
      }[];
    }
  >();
  for (const catalog_scope of ["prod", "dev", "combined"])
    for (const window_days of [2, 90]) {
      const lower = new Date(now);
      lower.setUTCHours(0, 0, 0, 0);
      lower.setUTCDate(lower.getUTCDate() - window_days);
      const selected = rows.filter(
        (row) =>
          (catalog_scope === "combined" || row.catalog === `open_jii_${catalog_scope}`) &&
          typeof row.observed_at === "string" &&
          Date.parse(row.observed_at) >= lower.getTime(),
      );
      const normalized = normalizeTelemetryRows(selected, now).observations;
      for (const device of devices) {
        const values = normalized.filter(
          (o) => o.kind === device.kind && o.canonicalId === device.canonical_id,
        );
        if (values.length)
          device.scope_facts.push({
            catalog_scope,
            window_days,
            first_seen_at: values[0].observedAt,
            last_observed_at: values[values.length - 1].observedAt,
          });
      }
      for (const count of aggregateTelemetryMeasurements(selected, now)) {
        const key = `${count.kind}:${count.canonicalId}:${count.day}`;
        const entry = daily.get(key) ?? {
          ...metadata,
          kind: count.kind,
          canonical_id: count.canonicalId,
          day: count.day,
          scope_counts: [],
        };
        let scope = entry.scope_counts.find(
          (s) => s.catalog_scope === catalog_scope && s.window_days === window_days,
        );
        if (!scope) {
          scope = {
            catalog_scope,
            window_days,
            samples: 0,
            counts_by_catalog: [],
          };
          entry.scope_counts.push(scope);
        }
        scope.samples += count.samples;
        scope.counts_by_catalog.push({
          catalog: count.catalog,
          samples: count.samples,
        });
        daily.set(key, entry);
      }
    }
  return {
    devices,
    device_status: [...daily.values()],
    refresh_status: [
      {
        ...metadata,
        source_watermark: now.toISOString(),
        devices_count: devices.length,
        device_status_count: daily.size,
        refresh_interval_minutes: 10,
      },
    ],
  };
}
