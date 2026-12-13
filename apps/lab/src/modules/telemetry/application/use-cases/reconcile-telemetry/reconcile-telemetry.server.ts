import { domainTransaction } from "../../../../../common/transaction.server.ts";
import type { Transaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import { writeEvent } from "../../../../equipment/application/services/register-events.server.ts";
import type { Asset } from "../../../../equipment/core/models/unit.ts";
import { rememberExperiment } from "../../../../equipment/core/rules/source-links.ts";
import { canonicalSerial } from "../../../../equipment/core/rules/unit-identity.ts";
import { operatorIdentifierHash } from "../../../../privacy/core/rules/privacy-identifiers.server.ts";
import type { TelemetryBatch, TelemetryHealth } from "../../../core/models/telemetry.ts";
import {
  acquireTelemetryDomainLock,
  deleteUnregisteredTelemetryDevice,
  insertTelemetryFault,
  insertUnregisteredTelemetryDevice,
  readOpenTelemetryFault,
  readRegisteredTelemetryUnits,
  readTelemetryPrivacySuppressions,
  readUnregisteredTelemetryDevice,
  resolveTelemetryFault,
  updateTelemetryUnit,
  updateUnregisteredTelemetryDevice,
  upsertTelemetryDailyCount,
} from "../../../infrastructure/repositories/telemetry-reconciliation.repository.server.ts";

const actor = "system:telemetry";
interface Fault {
  code: string;
  present: boolean | undefined;
  severity: "warning" | "fault";
  message: string;
}
const newer = (incoming: Date, existing: Date | null) => !existing || incoming > existing;
function instant(value: string | undefined | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}
function healthFaults(
  health: TelemetryHealth,
  changed: Set<keyof TelemetryHealth>,
  batteryLowV: number,
): (Fault & { fields: (keyof TelemetryHealth)[] })[] {
  const bool = (value: boolean | null | undefined, condition: boolean) =>
    typeof value === "boolean" ? value === condition : undefined;
  const entries: (Fault & { fields: (keyof TelemetryHealth)[] })[] = [
    {
      code: "power.no_input",
      fields: ["inputPresent"],
      present: bool(health.inputPresent, false),
      severity: "warning",
      message: "External power input is absent",
    },
    {
      code: "power.battery_low",
      fields: ["inputPresent", "batteryV"],
      present:
        health.inputPresent === true
          ? false
          : health.inputPresent === false && typeof health.batteryV === "number"
            ? health.batteryV < batteryLowV
            : undefined,
      severity: "fault",
      message: `Battery below ${batteryLowV} V without external power`,
    },
    {
      code: "storage.sd_io_lost",
      fields: ["sdIoLost"],
      present: bool(health.sdIoLost, true),
      severity: "fault",
      message: "SD card I/O lost",
    },
    {
      code: "storage.blocked",
      fields: ["storageBlocked"],
      present: bool(health.storageBlocked, true),
      severity: "fault",
      message: "Storage queue is blocked",
    },
    {
      code: "mqtt.publish_refused",
      fields: ["publishRefused"],
      present: typeof health.publishRefused === "number" ? health.publishRefused > 0 : undefined,
      severity: "warning",
      message: "MQTT publishes refused",
    },
    {
      code: "clock.suspect",
      fields: ["clockSuspect"],
      present: bool(health.clockSuspect, true),
      severity: "warning",
      message: "Device clock is suspect",
    },
  ];
  return entries.filter((entry) => entry.fields.some((field) => changed.has(field)));
}
async function reconcileFault(tx: Transaction, asset: Asset, fault: Fault, at: Date) {
  if (fault.present === undefined) return { opened: 0, resolved: 0 };
  const [open] = await readOpenTelemetryFault(tx, asset.id, fault.code);
  if (fault.present && !open) {
    const [error] = await insertTelemetryFault(tx, {
      assetId: asset.id,
      source: "openjii",
      code: fault.code,
      message: fault.message,
      severity: fault.severity,
      openedBy: actor,
      openedAt: at,
    });
    await writeEvent(tx, actor, "error_opened", asset.id, {
      errorId: error.id,
      code: fault.code,
      message: fault.message,
      observedAt: at.toISOString(),
    });
    return { opened: 1, resolved: 0 };
  }
  if (!fault.present && open) {
    await resolveTelemetryFault(tx, open.id, {
      resolvedAt: at,
      resolvedBy: actor,
      resolution: "Cleared by a newer explicit telemetry signal",
    });
    await writeEvent(tx, actor, "error_resolved", asset.id, {
      errorId: open.id,
      code: fault.code,
      resolution: "Cleared by telemetry",
      observedAt: at.toISOString(),
    });
    return { opened: 0, resolved: 1 };
  }
  return { opened: 0, resolved: 0 };
}

export function applyTelemetry(
  db: Database,
  batch: TelemetryBatch,
  options: { batteryLowV?: number } = {},
) {
  return domainTransaction(db, (tx) => applyTelemetryInTransaction(tx, batch, options));
}
export async function applyTelemetryInTransaction(
  tx: Transaction,
  batch: TelemetryBatch,
  options: { batteryLowV?: number } = {},
) {
  const batteryLowV = options.batteryLowV ?? 3.5;
  if (!Number.isFinite(batteryLowV) || batteryLowV <= 0 || batteryLowV > 20)
    throw new Error("BATTERY_LOW_V must be between 0 and 20");
  await acquireTelemetryDomainLock(tx);
  const suppressedOperators = new Set(
    (await readTelemetryPrivacySuppressions(tx)).map((row) => row.identifierHash),
  );
  const registered = await readRegisteredTelemetryUnits(tx);
  const index = new Map(
    registered.map(({ asset, kind }) => [`${kind}:${asset.serialNumber}`, asset]),
  );
  const matched = new Set<string>();
  const unknown = new Set<string>();
  const stats = {
    matched: 0,
    unregistered: 0,
    openedErrors: 0,
    resolvedErrors: 0,
    kitDrift: 0,
    dailyRows: 0,
    invalidIdentity: batch.invalidIdentityCount ?? 0,
    invalidTimestamp: batch.invalidTimestampCount ?? 0,
  };
  for (const observation of [...batch.observations].sort((a, b) =>
    a.observedAt.localeCompare(b.observedAt),
  )) {
    let serial: string;
    try {
      serial = canonicalSerial(observation.kind, observation.canonicalId);
    } catch {
      stats.invalidIdentity++;
      continue;
    }
    const observedAt = instant(observation.observedAt);
    if (!observedAt) {
      stats.invalidTimestamp++;
      continue;
    }
    const firstSeenAt = instant(observation.firstSeenAt) ?? observedAt;
    const key = `${observation.kind}:${serial}`;
    const asset = index.get(key);
    if (!asset) {
      unknown.add(key);
      const [candidate] = await readUnregisteredTelemetryDevice(tx, observation.kind, serial);
      const experimentProvenance = rememberExperiment(
        rememberExperiment(
          candidate?.experimentProvenance ?? null,
          observation.catalog,
          observation.experimentId,
          observation.observedAt,
        ),
        observation.catalog,
        observation.lastExperimentId,
        observation.observedAt,
      );
      if (!candidate)
        await insertUnregisteredTelemetryDevice(tx, {
          kind: observation.kind,
          canonicalId: serial,
          firstSeenAt,
          lastSeenAt: observedAt,
          catalog: observation.catalog,
          experimentProvenance,
          sampleName: observation.sampleName,
        });
      else
        await updateUnregisteredTelemetryDevice(tx, candidate.id, {
          experimentProvenance,
          firstSeenAt: firstSeenAt < candidate.firstSeenAt ? firstSeenAt : candidate.firstSeenAt,
          ...(observedAt > candidate.lastSeenAt
            ? {
                lastSeenAt: observedAt,
                catalog: observation.catalog,
                sampleName: observation.sampleName ?? candidate.sampleName,
              }
            : {}),
        });
    } else {
      matched.add(asset.id);
      await deleteUnregisteredTelemetryDevice(tx, observation.kind, serial);
      const measurementAt = observation.discoveryOnly ? null : instant(observation.lastSeenAt);
      if (measurementAt && newer(measurementAt, asset.lastSeenAt)) {
        asset.lastSeenAt = measurementAt;
        if (
          observation.lastUserId &&
          suppressedOperators.has(operatorIdentifierHash(observation.lastUserId))
        ) {
          asset.lastSeenBy = null;
          asset.lastSeenLat = null;
          asset.lastSeenLon = null;
        } else {
          asset.lastSeenBy = observation.lastUserId ?? asset.lastSeenBy;
          asset.lastSeenLat = observation.latitude ?? asset.lastSeenLat;
          asset.lastSeenLon = observation.longitude ?? asset.lastSeenLon;
        }
      }
      const firmwareAt = instant(observation.firmwareObservedAt);
      if (observation.firmware && firmwareAt && newer(firmwareAt, asset.fwObservedAt)) {
        if (asset.fwVersion !== observation.firmware)
          await writeEvent(tx, actor, "fw_updated", asset.id, {
            before: asset.fwVersion,
            firmware: observation.firmware,
            observedAt: firmwareAt.toISOString(),
          });
        asset.fwVersion = observation.firmware;
        asset.fwObservedAt = firmwareAt;
      }
      const healthAt = instant(observation.healthObservedAt);
      if (observation.health && healthAt) {
        const changed = new Set<keyof TelemetryHealth>();
        for (const field of Object.keys(observation.health) as (keyof TelemetryHealth)[]) {
          const value = observation.health[field];
          if (value == null || !newer(healthAt, instant(asset.healthSignalTimes[field]))) continue;
          Object.assign(asset.telemetryHealth, { [field]: value });
          asset.healthSignalTimes[field] = healthAt.toISOString();
          changed.add(field);
        }
        for (const fault of healthFaults(asset.telemetryHealth, changed, batteryLowV)) {
          const signalAt = new Date(
            Math.max(
              ...fault.fields.map(
                (field) => instant(asset.healthSignalTimes[field])?.getTime() ?? 0,
              ),
            ),
          );
          const result = await reconcileFault(tx, asset, fault, signalAt);
          stats.openedErrors += result.opened;
          stats.resolvedErrors += result.resolved;
        }
      }
      const qualityAt = instant(observation.qualityObservedAt);
      if (
        typeof observation.qualityFault === "boolean" &&
        qualityAt &&
        newer(qualityAt, asset.qualityObservedAt)
      ) {
        const result = await reconcileFault(
          tx,
          asset,
          {
            code: "ambit.quality_fault",
            present: observation.qualityFault,
            severity: "warning",
            message: "Ambit spectrum quality fault",
          },
          qualityAt,
        );
        stats.openedErrors += result.opened;
        stats.resolvedErrors += result.resolved;
        asset.qualityObservedAt = qualityAt;
      }
    }
    const attachmentsAt = instant(observation.attachmentsObservedAt);
    if (
      observation.kind === "ambyte" &&
      observation.attachedSensorIds &&
      attachmentsAt &&
      (!asset || newer(attachmentsAt, asset.attachmentsObservedAt))
    ) {
      const actual = new Set<string>();
      for (const child of observation.attachedSensorIds) {
        try {
          actual.add(canonicalSerial("ambit", child));
        } catch {
          stats.invalidIdentity++;
        }
      }
      if (asset) {
        asset.observedAttachedSerials = [...actual].sort();
        asset.attachmentsObservedAt = attachmentsAt;
      }
      for (const { asset: child, kind } of registered) {
        if (kind !== "ambit" || !newer(attachmentsAt, child.parentObservedAt)) continue;
        if (actual.has(child.serialNumber)) {
          child.observedParentSerial = serial;
          child.parentObservedAt = attachmentsAt;
        } else if (
          child.observedParentSerial === serial ||
          (asset && child.parentAssetId === asset.id && !child.parentObservedAt)
        ) {
          child.observedParentSerial = null;
          child.parentObservedAt = attachmentsAt;
        }
      }
    }
  }
  for (const { asset, kind } of registered) {
    if (kind === "ambit" && asset.parentObservedAt) {
      const parent = registered.find((row) => row.asset.id === asset.parentAssetId)?.asset;
      if ((parent?.serialNumber ?? null) !== asset.observedParentSerial) stats.kitDrift++;
    }
    if (kind === "ambyte" && asset.attachmentsObservedAt) {
      const expected = registered
        .filter((row) => row.kind === "ambit" && row.asset.parentAssetId === asset.id)
        .map((row) => row.asset.serialNumber)
        .sort();
      if (JSON.stringify(expected) !== JSON.stringify(asset.observedAttachedSerials))
        stats.kitDrift++;
    }
    const { id, ...fields } = asset;
    await updateTelemetryUnit(tx, id, fields);
  }
  const counts = new Map<string, { assetId: string; day: string; samples: number }>();
  for (const count of batch.daily) {
    let serial: string;
    try {
      serial = canonicalSerial(count.kind, count.canonicalId);
    } catch {
      stats.invalidIdentity++;
      continue;
    }
    const asset = index.get(`${count.kind}:${serial}`);
    if (
      !asset ||
      !/^\d{4}-\d{2}-\d{2}$/.test(count.day) ||
      !Number.isSafeInteger(count.samples) ||
      count.samples < 0
    )
      continue;
    const key = `${asset.id}:${count.day}`;
    const value = counts.get(key) ?? {
      assetId: asset.id,
      day: count.day,
      samples: 0,
    };
    value.samples += count.samples;
    counts.set(key, value);
  }
  for (const row of counts.values()) await upsertTelemetryDailyCount(tx, row);
  stats.dailyRows = counts.size;
  stats.matched = matched.size;
  stats.unregistered = unknown.size;
  return stats;
}
