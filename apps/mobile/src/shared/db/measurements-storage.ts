import AsyncStorage from "@react-native-async-storage/async-storage";
import { asc, eq, and, gte, isNull, lt, or, inArray, count, desc, sql } from "drizzle-orm";
import { DateTime, Duration } from "luxon";
import { v4 as uuidv4 } from "uuid";
import {
  compressForStorage,
  decompressFromStorage,
} from "~/shared/compression/storage-compression";
import type { AnswerData } from "~/shared/measurements/convert-cycle-answers-to-array";
import { parseQuestions } from "~/shared/measurements/convert-cycle-answers-to-array";
import { getCommentFromMeasurementResult } from "~/shared/measurements/measurement-annotations";
import { createLogger } from "~/shared/observability/logger";

import { buildIngestTopicPrefix } from "@repo/api/transforms/iot-topic";

import { db } from "./client";
import type { MeasurementStatus } from "./measurement-status";
import { measurements } from "./schema";

const log = createLogger("measurements");

const LEGACY_PREFIXES = [
  { prefix: "FAILED_UPLOAD_", status: "failed" as const },
  { prefix: "SUCCESSFUL_UPLOAD_", status: "successful" as const },
];

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export type { MeasurementStatus } from "./measurement-status";
export { UNSYNCED_STATUSES, isUnsynced } from "./measurement-status";

export interface Measurement {
  topic: string;
  measurementResult: Record<string, unknown>;
  metadata: { experimentName: string; protocolName: string; timestamp: string };
}

let migrationPromise: Promise<void> | null = null;

async function migrateLegacyEntries(): Promise<void> {
  const allKeys = await AsyncStorage.getAllKeys();

  for (const { prefix, status } of LEGACY_PREFIXES) {
    const legacyKeys = allKeys.filter((k) => k.startsWith(prefix));
    if (legacyKeys.length === 0) continue;

    const entries = await AsyncStorage.multiGet(legacyKeys);
    const migratedKeys: string[] = [];

    for (const [key, value] of entries) {
      if (!value) continue;
      try {
        const parsed = decompressFromStorage<Measurement>(value);
        if (!isValidMeasurement(parsed)) continue;

        const id = key.replace(prefix, "");
        const createdAtDate = new Date(parsed.metadata.timestamp);
        const createdAt = isFinite(createdAtDate.getTime()) ? { createdAt: createdAtDate } : {};
        const derived = deriveListColumns(parsed.measurementResult, parsed.metadata.timestamp);

        db.insert(measurements)
          .values({
            id,
            status,
            topic: parsed.topic,
            measurementResult: compressForStorage(parsed.measurementResult),
            experimentName: parsed.metadata.experimentName,
            protocolName: parsed.metadata.protocolName,
            timestamp: parsed.metadata.timestamp,
            questionsText: derived.questionsText,
            hasComment: derived.hasComment,
            dayKey: derived.dayKey,
            workbookRunId: derived.workbookRunId,
            ...createdAt,
          })
          .onConflictDoNothing()
          .run();

        migratedKeys.push(key);
      } catch {
        // Skip corrupt entries
      }
    }

    await AsyncStorage.multiRemove(migratedKeys);
    log.info("migrated legacy entries", { count: legacyKeys.length, status });
  }
}

async function ensureMigrated(): Promise<void> {
  if (migrationPromise) {
    await migrationPromise;
    return;
  }
  migrationPromise = (async () => {
    try {
      await migrateLegacyEntries();
    } catch (err) {
      migrationPromise = null;
      log.warn("Legacy migration failed", { err: (err as Error)?.message });
      throw err;
    }
  })();
  await migrationPromise;
}

export async function saveMeasurement(
  upload: Measurement,
  status: MeasurementStatus,
): Promise<string> {
  await ensureMigrated();
  const id = uuidv4();
  const derived = deriveListColumns(upload.measurementResult, upload.metadata.timestamp);
  db.insert(measurements)
    .values({
      id,
      status,
      topic: upload.topic,
      measurementResult: compressForStorage(upload.measurementResult),
      experimentName: upload.metadata.experimentName,
      protocolName: upload.metadata.protocolName,
      timestamp: upload.metadata.timestamp,
      questionsText: derived.questionsText,
      hasComment: derived.hasComment,
      dayKey: derived.dayKey,
      workbookRunId: derived.workbookRunId,
    })
    .run();
  return id;
}

// Computed at save/update time so the list query never decompresses
// measurement_result. Keep this in sync with the schema columns.
function deriveListColumns(
  measurementResult: Record<string, unknown>,
  timestamp: string,
): {
  questionsText: string;
  hasComment: boolean;
  dayKey: string;
  workbookRunId: string;
} {
  return {
    questionsText: JSON.stringify(parseQuestions(measurementResult)),
    hasComment: !!getCommentFromMeasurementResult(measurementResult),
    dayKey: computeDayKey(timestamp),
    workbookRunId: extractWorkbookRunId(measurementResult),
  };
}

// The workbook attempt a payload belongs to; "" when it carries none (payloads
// written before run ids existed, dev seeds). Never null, so the legacy
// backfill can't keep rescanning the same row on every launch.
export function extractWorkbookRunId(measurementResult: Record<string, unknown>): string {
  const runId = measurementResult.workbook_run_id;
  return typeof runId === "string" ? runId : "";
}

// Local calendar date "YYYY-MM-DD" for `timestamp` in the zone the phone is in
// now, so the Recent list buckets by day without parsing timestamps at render
// time. Defaults to today when the timestamp is unparseable. See OJD-1470.
export function computeDayKey(timestamp: string): string {
  try {
    const dt = DateTime.fromISO(timestamp, { zone: "utc" }).toLocal();
    if (dt.isValid) return dt.toFormat("yyyy-MM-dd");
  } catch {
    // fall through to today
  }
  return DateTime.now().toFormat("yyyy-MM-dd");
}

// `questions_text` is plain JSON written by `deriveListColumns`. A malformed or
// non-array value (legacy data, manual edit, partial migration) falls back to
// an empty array for that row alone, so it can't masquerade as `AnswerData[]`
// downstream or break the whole list.
function safeParseQuestionsText(text: string | null, id: string): AnswerData[] {
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) {
      log.warn("questions_text not an array", { id, type: typeof parsed });
      return [];
    }
    return parsed as AnswerData[];
  } catch (err) {
    log.warn("questions_text malformed", { id, err: (err as Error)?.message });
    return [];
  }
}

export interface StoredMeasurement {
  id: string;
  status: MeasurementStatus;
  data: Measurement;
}

export type MeasurementCounts = Record<MeasurementStatus, number>;

/** Rejects when the read fails: a zero would say that everything is uploaded. */
export async function countMeasurementsByStatus(): Promise<MeasurementCounts> {
  await ensureMigrated();
  try {
    const rows = db
      .select({ status: measurements.status, total: count() })
      .from(measurements)
      .groupBy(measurements.status)
      .all();
    const out: MeasurementCounts = { pending: 0, failed: 0, successful: 0 };
    for (const r of rows) {
      out[r.status] = r.total;
    }
    return out;
  } catch (error) {
    log.error("Failed to count measurements", { err: (error as Error)?.message });
    throw error;
  }
}

/**
 * Count measurements per experiment name since `sinceIso` (an ISO timestamp).
 * Used to surface recently-active experiments first in the flow picker.
 * `timestamp` is stored as a UTC ISO string, so a lexicographic `>=` compare
 * is a correct time filter.
 */
export async function countRecentMeasurementsByExperiment(
  sinceIso: string,
): Promise<Record<string, number>> {
  await ensureMigrated();
  try {
    const rows = db
      .select({ name: measurements.experimentName, total: count() })
      .from(measurements)
      .where(gte(measurements.timestamp, sinceIso))
      .groupBy(measurements.experimentName)
      .all();
    const out: Record<string, number> = {};
    for (const r of rows) out[r.name] = r.total;
    return out;
  } catch (error) {
    log.error("Failed to count recent measurements by experiment", {
      err: (error as Error)?.message,
    });
    return {};
  }
}

/**
 * Row shape returned by `getMeasurementsList`: exactly what the list UI
 * needs to render a row, with no compressed blob. `questions` is already
 * parsed from the `questions_text` plain-text column populated at save time.
 * `hasComment` powers the row badge without touching `measurement_result`.
 */
export interface MeasurementListRow {
  id: string;
  status: MeasurementStatus;
  experimentName: string;
  protocolName: string;
  timestamp: string;
  questions: AnswerData[];
  hasComment: boolean;
  dayKey: string;
  /** Workbook attempt this row belongs to; "" when it has none. */
  workbookRunId: string;
  /** Error kind behind a `failed` status; null for every other status. */
  failureReason: string | null;
}

const LIST_COLUMNS = {
  id: measurements.id,
  status: measurements.status,
  experimentName: measurements.experimentName,
  protocolName: measurements.protocolName,
  timestamp: measurements.timestamp,
  questionsText: measurements.questionsText,
  hasComment: measurements.hasComment,
  dayKey: measurements.dayKey,
  workbookRunId: measurements.workbookRunId,
  failureReason: measurements.failureReason,
};

type ListColumns = Pick<typeof measurements.$inferSelect, keyof typeof LIST_COLUMNS>;

function toListRow(r: ListColumns): MeasurementListRow {
  return {
    id: r.id,
    status: r.status,
    experimentName: r.experimentName,
    protocolName: r.protocolName,
    timestamp: r.timestamp,
    // Legacy rows pending backfill have questionsText === null; treat as
    // empty. One malformed questions_text falls back per-row so the rest
    // of the list still renders.
    questions: safeParseQuestionsText(r.questionsText, r.id),
    hasComment: !!r.hasComment,
    dayKey: r.dayKey ?? "",
    // NULL means "legacy row, not backfilled yet"; both it and "" mean the
    // row groups on its own.
    workbookRunId: r.workbookRunId ?? "",
    failureReason: r.failureReason,
  };
}

// A row stores no experiment id of its own; its topic carries it.
function isOfExperiment(experimentId: string) {
  const prefix = buildIngestTopicPrefix(experimentId, "");
  return eq(sql`substr(${measurements.topic}, 1, ${prefix.length})`, prefix);
}

/**
 * Lean fetch for the list screen. Never reads `measurement_result`, never
 * decompresses, never runs Zod. Driven by SQL `ORDER BY timestamp DESC` with
 * a covering index from migration 0002. Use `getMeasurement(id)` to load the
 * full payload when the detail modal opens. Like the other list reads it
 * rejects when it fails, so that no screen takes a failure for an empty phone.
 */
export async function getMeasurementsList(
  status: MeasurementStatus[],
  opts: { limit: number; offset: number; experimentId?: string },
): Promise<MeasurementListRow[]> {
  await ensureMigrated();
  if (status.length === 0) return [];
  try {
    const rows = db
      .select(LIST_COLUMNS)
      .from(measurements)
      .where(
        and(
          inArray(measurements.status, status),
          opts.experimentId ? isOfExperiment(opts.experimentId) : undefined,
        ),
      )
      // `id` tiebreaker keeps pages stable when several rows share a timestamp;
      // otherwise OFFSET pagination can duplicate or skip rows between pages.
      .orderBy(desc(measurements.timestamp), desc(measurements.id))
      .limit(opts.limit)
      .offset(opts.offset)
      .all();
    return rows.map(toListRow);
  } catch (error) {
    log.error("Failed to fetch measurements list", { err: (error as Error)?.message });
    throw error;
  }
}

/**
 * The lean rows of one day, oldest first, whatever their status. Goes by the
 * moment of the reading, since `day_key` is the day in the zone it was saved
 * in. Only a row without a readable moment falls back to it.
 */
export async function getMeasurementsOfDay({
  from,
  to,
}: {
  from: Date;
  to: Date;
}): Promise<MeasurementListRow[]> {
  await ensureMigrated();
  try {
    const rows = db
      .select(LIST_COLUMNS)
      .from(measurements)
      .where(
        or(
          and(
            gte(measurements.timestamp, from.toISOString()),
            lt(measurements.timestamp, to.toISOString()),
          ),
          and(
            eq(measurements.dayKey, computeDayKey(from.toISOString())),
            isNull(sql`julianday(${measurements.timestamp})`),
          ),
        ),
      )
      .orderBy(asc(measurements.timestamp), asc(measurements.id))
      .all();
    return rows.map(toListRow);
  } catch (error) {
    log.error("Failed to fetch measurements of a day", { err: (error as Error)?.message });
    throw error;
  }
}

/** Last row of the previous page; the next one continues right behind it. */
export type MeasurementsCursor = Pick<MeasurementListRow, "status" | "timestamp" | "id">;

/**
 * Same lean rows, one status after the other in the order given, newest first
 * within each. Continues from a cursor instead of an offset: a row that
 * settles moves to another status, and an offset would then skip rows that
 * were never loaded. A settled row can come back in a later page, so callers
 * drop repeated ids.
 */
export async function getMeasurementsByStatus(
  statuses: readonly MeasurementStatus[],
  opts: { limit: number; after?: MeasurementsCursor },
): Promise<MeasurementListRow[]> {
  await ensureMigrated();
  const { limit, after } = opts;
  const remaining = after ? statuses.slice(statuses.indexOf(after.status)) : statuses;
  const out: MeasurementListRow[] = [];
  try {
    for (const status of remaining) {
      if (out.length >= limit) break;
      const behindCursor =
        after?.status === status
          ? or(
              lt(measurements.timestamp, after.timestamp),
              and(eq(measurements.timestamp, after.timestamp), lt(measurements.id, after.id)),
            )
          : undefined;
      const rows = db
        .select(LIST_COLUMNS)
        .from(measurements)
        .where(and(eq(measurements.status, status), behindCursor))
        .orderBy(desc(measurements.timestamp), desc(measurements.id))
        .limit(limit - out.length)
        .all();
      out.push(...rows.map(toListRow));
    }
    return out;
  } catch (error) {
    log.error("Failed to fetch measurements by status", { err: (error as Error)?.message });
    throw error;
  }
}

/**
 * Every measurement id belonging to one workbook run, straight from storage —
 * independent of which page, status filter, or day split the list currently
 * renders. Run-level actions (delete/upload) resolve membership here so they
 * act on the whole run, not the visible slice. Pass `statuses` to narrow the
 * set (e.g. UNSYNCED_STATUSES for upload). Rethrows so the caller's
 * confirmation can report a lookup failure instead of acting on nothing.
 */
export async function getMeasurementIdsByRunId(
  runId: string,
  statuses?: readonly MeasurementStatus[],
): Promise<string[]> {
  // "" is the sentinel for "no run" (backfill and new saves both write it), so
  // querying with it would match every non-run measurement. Callers guard on a
  // truthy runId; this keeps a forgetful future caller safe too.
  if (!runId) return [];
  await ensureMigrated();
  try {
    const where =
      statuses && statuses.length > 0
        ? and(eq(measurements.workbookRunId, runId), inArray(measurements.status, [...statuses]))
        : eq(measurements.workbookRunId, runId);
    const rows = db.select({ id: measurements.id }).from(measurements).where(where).all();
    return rows.map((r) => r.id);
  } catch (error) {
    log.error("Failed to fetch measurement ids for run", {
      runId,
      err: (error as Error)?.message,
    });
    throw error;
  }
}

/**
 * Ids of every measurement in the given statuses, without reading payloads.
 * Enqueueing uploads needs only the ids, and decoding every unsynced payload
 * to get them runs on the JS thread.
 */
export async function getMeasurementIds(statuses: readonly MeasurementStatus[]): Promise<string[]> {
  await ensureMigrated();
  if (statuses.length === 0) return [];
  try {
    const rows = db
      .select({ id: measurements.id })
      .from(measurements)
      .where(inArray(measurements.status, [...statuses]))
      .all();
    return rows.map((r) => r.id);
  } catch (error) {
    log.error("Failed to fetch measurement ids", { err: error });
    throw error;
  }
}

/**
 * Fetch a single full row by id, including the decompressed
 * `measurementResult`. Used by the detail modal on open and by paths that
 * need the full payload (comment editing, MQTT publish).
 */
export async function getMeasurement(id: string): Promise<StoredMeasurement | null> {
  await ensureMigrated();
  try {
    const row = db.select().from(measurements).where(eq(measurements.id, id)).get();
    if (!row) return null;
    return {
      id: row.id,
      status: row.status,
      data: {
        topic: row.topic,
        measurementResult: decompressFromStorage(row.measurementResult),
        metadata: {
          experimentName: row.experimentName,
          protocolName: row.protocolName,
          timestamp: row.timestamp,
        },
      },
    };
  } catch (error) {
    log.error("Failed to fetch measurement by id", { id, err: (error as Error)?.message });
    return null;
  }
}

export async function getMeasurements(
  status: MeasurementStatus | MeasurementStatus[],
): Promise<StoredMeasurement[]> {
  try {
    await ensureMigrated();
    const statusList = Array.isArray(status) ? status : [status];
    if (statusList.length === 0) return [];
    const whereClause =
      statusList.length === 1
        ? eq(measurements.status, statusList[0])
        : inArray(measurements.status, statusList);
    const rows = db.select().from(measurements).where(whereClause).all();

    return rows
      .map((row): StoredMeasurement | null => {
        try {
          return {
            id: row.id,
            status: row.status,
            data: {
              topic: row.topic,
              measurementResult: decompressFromStorage(row.measurementResult),
              metadata: {
                experimentName: row.experimentName,
                protocolName: row.protocolName,
                timestamp: row.timestamp,
              },
            },
          };
        } catch {
          return null;
        }
      })
      .filter((m): m is StoredMeasurement => m !== null);
  } catch (error) {
    log.error("Failed to fetch measurements", { err: (error as Error)?.message });
    throw error;
  }
}

// Alias kept for call sites that read by id (e.g. the Outbox worker). The
// query/decompress/error-handling lives once in getMeasurement; this wraps
// it so the two can't drift.
export async function getMeasurementById(id: string): Promise<StoredMeasurement | null> {
  return getMeasurement(id);
}

export async function updateMeasurement(key: string, data: Measurement): Promise<void> {
  await ensureMigrated();
  try {
    const derived = deriveListColumns(data.measurementResult, data.metadata.timestamp);
    db.update(measurements)
      .set({
        topic: data.topic,
        measurementResult: compressForStorage(data.measurementResult),
        experimentName: data.metadata.experimentName,
        protocolName: data.metadata.protocolName,
        timestamp: data.metadata.timestamp,
        questionsText: derived.questionsText,
        hasComment: derived.hasComment,
        dayKey: derived.dayKey,
        workbookRunId: derived.workbookRunId,
      })
      .where(eq(measurements.id, key))
      .run();
  } catch (error) {
    log.error("Failed to update measurement", { key, err: (error as Error)?.message });
    // Rethrown so comment/flag edits can keep the modal open and report the
    // failure instead of looking saved.
    throw error;
  }
}

export async function markAsFailed(key: string, reason?: string): Promise<void> {
  await ensureMigrated();
  try {
    db.update(measurements)
      .set({ status: "failed", failureReason: reason ?? null })
      // An already-failed row is retried on every foreground, so it must be
      // able to replace its reason with why it failed this time.
      .where(and(eq(measurements.id, key), inArray(measurements.status, ["pending", "failed"])))
      .run();
  } catch (error) {
    log.error("Failed to mark measurement as failed", { key, err: (error as Error)?.message });
    throw error;
  }
}

export async function markAsSuccessful(key: string): Promise<void> {
  await ensureMigrated();
  try {
    // Accept transitions from any pre-success state. A retry of a previously
    // "failed" row that finally goes through still ends at "successful".
    db.update(measurements)
      // Clear the reason: a row that finally goes through must not keep
      // explaining a failure it recovered from.
      .set({ status: "successful", failureReason: null })
      .where(and(eq(measurements.id, key), inArray(measurements.status, ["pending", "failed"])))
      .run();
  } catch (error) {
    log.error("Failed to mark measurement as successful", { key, err: (error as Error)?.message });
    throw error;
  }
}

export async function removeMeasurement(key: string): Promise<void> {
  await ensureMigrated();
  try {
    db.delete(measurements).where(eq(measurements.id, key)).run();
  } catch (error) {
    log.error("Failed to remove measurement", { key, err: (error as Error)?.message });
    throw error;
  }
}

// One statement for a whole workbook run, so the list settles in a single
// invalidation instead of one per row. The status is part of it: a reading that
// got another one while the person was asked stays on the phone.
export async function removeMeasurements(
  keys: readonly string[],
  statuses: readonly MeasurementStatus[],
): Promise<void> {
  await ensureMigrated();
  if (keys.length === 0) return;
  try {
    db.delete(measurements)
      .where(and(inArray(measurements.id, [...keys]), inArray(measurements.status, [...statuses])))
      .run();
  } catch (error) {
    log.error("Failed to remove measurements", {
      count: keys.length,
      err: (error as Error)?.message,
    });
    // Rethrown so the caller's confirmation can report the failure instead of
    // reporting success over rows that are still there.
    throw error;
  }
}

export async function clearMeasurements(status: MeasurementStatus): Promise<void> {
  await ensureMigrated();
  try {
    db.delete(measurements).where(eq(measurements.status, status)).run();
  } catch (error) {
    log.error("Failed to clear measurements", { status, err: (error as Error)?.message });
    // Rethrown so the confirmation can report the failure instead of
    // reporting success over rows that are still there.
    throw error;
  }
}

export async function pruneExpiredMeasurements(): Promise<void> {
  await ensureMigrated();
  try {
    const cutoff = new Date(Date.now() - MAX_AGE_MS);
    const result = db
      .delete(measurements)
      .where(and(eq(measurements.status, "successful"), lt(measurements.createdAt, cutoff)))
      .run();
    log.info("pruned successful uploads", {
      count: result.changes,
      older_than_days: Duration.fromMillis(MAX_AGE_MS).as("days"),
    });
  } catch (error) {
    log.warn("Prune failed", { err: (error as Error)?.message });
  }
}

function isValidMeasurement(obj: any): obj is Measurement {
  return (
    typeof obj === "object" &&
    typeof obj.topic === "string" &&
    typeof obj.measurementResult === "object" &&
    typeof obj.metadata === "object"
  );
}
