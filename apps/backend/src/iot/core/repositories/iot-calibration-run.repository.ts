import { Injectable, Inject } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import {
  zAppliedCalibrationBlocks,
  zCalibrationBlocks,
  zCalibrationRunParams,
  zCalibrationRunPayload,
  zCalibrationWriteExchanges,
  zCalibrationWriteResults,
  zRecordedBenchInstrumentList,
  zSkippedSeriesList,
  zUnitNameWrite,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  AppliedCalibrationBlocks,
  CalibrationBlocks,
  CalibrationRunBlockSummary,
  CalibrationRunParams,
  CalibrationRunPayload,
  CalibrationWriteExchanges,
  CalibrationWriteResults,
  RecordedBenchInstrumentList,
  SkippedSeriesList,
  UnitNameWrite,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  alias,
  and,
  asc,
  calibrationDefinitionVersions,
  calibrationDefinitions,
  calibrationRuns,
  desc,
  deviceCalibrationWrites,
  deviceCalibrations,
  eq,
  getTableColumns,
  inArray,
  iotDevices,
  isNull,
  profiles,
  sql,
} from "@repo/database";
import type { DatabaseInstance, DbOrTx } from "@repo/database";

import { AppError, Result, tryCatch } from "../../../common/utils/fp-utils";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import type {
  CalibrationRunSummaryDto,
  CalibrationRunWithVersionDto,
  DeviceCalibrationDto,
  DeviceCalibrationSummaryDto,
  DeviceCalibrationWriteDto,
  DeviceCalibrationWriteSummaryDto,
  RecordedCalibrationDefinitionRunDto,
  RecordedCalibrationRunDetailDto,
} from "../models/iot-calibration.model";

interface InsertRunDto {
  definitionId: string;
  /** The released version the run relied on; null records a test run of a draft. */
  definitionVersionId: string | null;
  deviceId: string;
  requestedBy: string;
  inputSource: "bench_wizard" | "external_bench";
  status: "running" | "computed";
  payload?: unknown;
  params?: CalibrationRunParams;
  blocks?: CalibrationBlocks;
  skippedSeries?: SkippedSeriesList;
  instruments?: RecordedBenchInstrumentList;
  unitName?: UnitNameWrite;
  preInfo?: Record<string, unknown>;
  postInfo?: Record<string, unknown>;
  firmwareVersion?: string;
  sittingId?: string;
  finishedAt?: Date;
}

/** Statuses a reviewer may close. A run still computing flips on its own when the sandbox answers. */
export const REJECTABLE_STATUSES = ["computed", "compute_failed", "error"] as const;

const { payload: _payload, ...runSummaryColumns } = getTableColumns(calibrationRuns);
const { exchanges: _exchanges, ...writeSummaryColumns } = getTableColumns(deviceCalibrationWrites);

interface RunResultDto {
  status: "computed" | "compute_failed" | "error";
  blocks?: CalibrationBlocks;
  errorMessage?: string;
}

interface WriteReportDto {
  writeId: string;
  reportedBy: string;
  writeResults: CalibrationWriteResults;
  exchanges: CalibrationWriteExchanges;
  postInfo?: Record<string, unknown>;
  verification?: CalibrationRunPayload;
  reportedSerial?: string;
}

@Injectable()
export class IotCalibrationRunRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async create(dto: InsertRunDto): Promise<Result<CalibrationRunWithVersionDto>> {
    return tryCatch(async () => {
      const results = await this.database.insert(calibrationRuns).values(dto).returning();
      return this.withVersion(results[0].id);
    });
  }

  async saveResult(
    runId: string,
    result: RunResultDto,
  ): Promise<Result<CalibrationRunWithVersionDto>> {
    return tryCatch(async () => {
      await this.database
        .update(calibrationRuns)
        .set({
          status: result.status,
          blocks: result.blocks ?? null,
          errorMessage: result.errorMessage ?? null,
          finishedAt: new Date(),
        })
        .where(eq(calibrationRuns.id, runId));
      return this.withVersion(runId);
    });
  }

  async findById(runId: string): Promise<Result<CalibrationRunWithVersionDto | null>> {
    return tryCatch(async () => {
      const rows = await this.selectWithVersion().where(eq(calibrationRuns.id, runId));
      return rows.length > 0 ? this.parseRun(rows[0]) : null;
    });
  }

  /** Left-joined to both people's profiles, so a person without one never hides the run. */
  async findDetailById(runId: string): Promise<Result<RecordedCalibrationRunDetailDto | null>> {
    return tryCatch(async () => {
      const requester = alias(profiles, "requester_profiles");
      const reviewer = alias(profiles, "reviewer_profiles");

      const rows = await this.database
        .select({
          run: calibrationRuns,
          definitionVersion: calibrationDefinitionVersions.version,
          requesterFirstName: getAnonymizedFirstName(requester),
          requesterLastName: getAnonymizedLastName(requester),
          reviewerFirstName: getAnonymizedFirstName(reviewer),
          reviewerLastName: getAnonymizedLastName(reviewer),
        })
        .from(calibrationRuns)
        .leftJoin(
          calibrationDefinitionVersions,
          eq(calibrationRuns.definitionVersionId, calibrationDefinitionVersions.id),
        )
        .leftJoin(requester, eq(calibrationRuns.requestedBy, requester.userId))
        .leftJoin(reviewer, eq(calibrationRuns.reviewedBy, reviewer.userId))
        .where(eq(calibrationRuns.id, runId));

      const row = rows.at(0);
      if (row === undefined) {
        return null;
      }
      return {
        ...this.parseRun(row),
        requestedByName: this.nameOf(
          row.run.requestedBy,
          row.requesterFirstName,
          row.requesterLastName,
        ),
        reviewedByName: this.nameOf(
          row.run.reviewedBy,
          row.reviewerFirstName,
          row.reviewerLastName,
        ),
      };
    });
  }

  /** The names a notification about the run shows; a nameless device goes by its serial number. */
  async findRunLabels(
    runId: string,
  ): Promise<Result<{ deviceName: string; definitionName: string } | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          deviceName: sql<string>`COALESCE(${iotDevices.name}, ${iotDevices.serialNumber})`,
          definitionName: calibrationDefinitions.name,
        })
        .from(calibrationRuns)
        .innerJoin(iotDevices, eq(calibrationRuns.deviceId, iotDevices.id))
        .innerJoin(
          calibrationDefinitions,
          eq(calibrationRuns.definitionId, calibrationDefinitions.id),
        )
        .where(eq(calibrationRuns.id, runId))
        .limit(1);
      return rows.at(0) ?? null;
    });
  }

  /** A device with runs cannot be deleted: the delete would take its runs and calibrations with it. */
  async countByDevice(deviceId: string): Promise<Result<number>> {
    return tryCatch(async () => {
      const [row] = await this.database
        .select({ runs: sql<number>`count(*)::int` })
        .from(calibrationRuns)
        .where(eq(calibrationRuns.deviceId, deviceId));
      return row.runs;
    });
  }

  /** The readings stay out of the list: they are read once per run, not once per device page. */
  async listByDevice(deviceId: string): Promise<Result<CalibrationRunSummaryDto[]>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          run: runSummaryColumns,
          definitionVersion: calibrationDefinitionVersions.version,
        })
        .from(calibrationRuns)
        .leftJoin(
          calibrationDefinitionVersions,
          eq(calibrationRuns.definitionVersionId, calibrationDefinitionVersions.id),
        )
        .where(eq(calibrationRuns.deviceId, deviceId))
        .orderBy(desc(calibrationRuns.createdAt));
      return rows.map((row) => ({
        ...row.run,
        definitionVersion: row.definitionVersion,
        ...this.parseRunRecords(row.run),
      }));
    });
  }

  /**
   * One calibration's runs on the given devices, newest first, without the readings. Each block
   * keeps only its coefficients and R², and the write state comes from the run's approval.
   */
  async listByDefinition(
    definitionId: string,
    deviceIds: string[],
  ): Promise<Result<RecordedCalibrationDefinitionRunDto[]>> {
    return tryCatch(async () => {
      const requester = alias(profiles, "requester_profiles");
      const reviewer = alias(profiles, "reviewer_profiles");

      const rows = await this.database
        .select({
          id: calibrationRuns.id,
          definitionId: calibrationRuns.definitionId,
          definitionVersion: calibrationDefinitionVersions.version,
          definitionVersionId: calibrationRuns.definitionVersionId,
          deviceId: calibrationRuns.deviceId,
          deviceName: sql<string>`COALESCE(${iotDevices.name}, ${iotDevices.serialNumber})`,
          status: calibrationRuns.status,
          requestedBy: calibrationRuns.requestedBy,
          reviewedBy: calibrationRuns.reviewedBy,
          reviewedAt: calibrationRuns.reviewedAt,
          finishedAt: calibrationRuns.finishedAt,
          createdAt: calibrationRuns.createdAt,
          blocks: calibrationRuns.blocks,
          instruments: calibrationRuns.instruments,
          writtenToDeviceAt: deviceCalibrations.writtenToDeviceAt,
          requesterFirstName: getAnonymizedFirstName(requester),
          requesterLastName: getAnonymizedLastName(requester),
          reviewerFirstName: getAnonymizedFirstName(reviewer),
          reviewerLastName: getAnonymizedLastName(reviewer),
        })
        .from(calibrationRuns)
        .innerJoin(iotDevices, eq(calibrationRuns.deviceId, iotDevices.id))
        .leftJoin(
          calibrationDefinitionVersions,
          eq(calibrationRuns.definitionVersionId, calibrationDefinitionVersions.id),
        )
        .leftJoin(deviceCalibrations, eq(deviceCalibrations.runId, calibrationRuns.id))
        .leftJoin(requester, eq(calibrationRuns.requestedBy, requester.userId))
        .leftJoin(reviewer, eq(calibrationRuns.reviewedBy, reviewer.userId))
        .where(
          and(
            eq(calibrationRuns.definitionId, definitionId),
            inArray(calibrationRuns.deviceId, deviceIds),
          ),
        )
        .orderBy(desc(calibrationRuns.createdAt));

      return rows.map(
        ({
          requesterFirstName,
          requesterLastName,
          reviewerFirstName,
          reviewerLastName,
          blocks,
          instruments,
          ...run
        }) => ({
          ...run,
          requestedByName: this.nameOf(run.requestedBy, requesterFirstName, requesterLastName),
          reviewedByName: this.nameOf(run.reviewedBy, reviewerFirstName, reviewerLastName),
          blocks: blocks == null ? null : this.summariseBlocks(zCalibrationBlocks.parse(blocks)),
          instruments: instruments == null ? null : zRecordedBenchInstrumentList.parse(instruments),
        }),
      );
    });
  }

  /**
   * One transaction: the previous active row is superseded and the new one inserted under
   * the partial unique index, so two approvals cannot both leave an active row.
   */
  async approve(
    runId: string,
    deviceId: string,
    blocks: AppliedCalibrationBlocks,
    reviewedBy: string,
  ): Promise<Result<DeviceCalibrationDto>> {
    return tryCatch(async () => {
      return this.database.transaction(async (tx) => {
        // The status was checked before this transaction opened. Re-asserting it here is
        // what stops a concurrent reject from leaving the run rejected with an active
        // calibration still standing behind it.
        const claimed = await tx
          .update(calibrationRuns)
          .set({ status: "approved", reviewedBy, reviewedAt: new Date() })
          .where(and(eq(calibrationRuns.id, runId), eq(calibrationRuns.status, "computed")))
          .returning({ id: calibrationRuns.id });
        if (claimed.length === 0) {
          throw AppError.conflict("This run was already reviewed");
        }

        await tx
          .update(deviceCalibrations)
          .set({ supersededAt: sql`(now() AT TIME ZONE 'UTC')` })
          .where(
            and(eq(deviceCalibrations.deviceId, deviceId), isNull(deviceCalibrations.supersededAt)),
          );

        const inserted = await tx
          .insert(deviceCalibrations)
          .values({ deviceId, runId, blocks, approvedBy: reviewedBy })
          .returning();

        return this.parseCalibration(inserted[0], []);
      });
    });
  }

  /** Closes a computed run, and a failed one, which otherwise has no terminal state to reach. */
  async reject(runId: string, reviewedBy: string): Promise<Result<CalibrationRunWithVersionDto>> {
    return tryCatch(async () => {
      const claimed = await this.database
        .update(calibrationRuns)
        .set({ status: "rejected", reviewedBy, reviewedAt: new Date() })
        .where(
          and(
            eq(calibrationRuns.id, runId),
            inArray(calibrationRuns.status, [...REJECTABLE_STATUSES]),
          ),
        )
        .returning({ id: calibrationRuns.id });
      if (claimed.length === 0) {
        throw AppError.conflict("This run was already reviewed");
      }
      return this.withVersion(runId);
    });
  }

  async findActiveByDevice(deviceId: string): Promise<Result<DeviceCalibrationDto | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select()
        .from(deviceCalibrations)
        .where(
          and(eq(deviceCalibrations.deviceId, deviceId), isNull(deviceCalibrations.supersededAt)),
        );
      return (await this.withWrites(this.database, rows)).at(0) ?? null;
    });
  }

  async listCalibrationsByDevice(deviceId: string): Promise<Result<DeviceCalibrationDto[]>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select()
        .from(deviceCalibrations)
        .where(eq(deviceCalibrations.deviceId, deviceId))
        .orderBy(desc(deviceCalibrations.validFrom));
      return this.withWrites(this.database, rows);
    });
  }

  /**
   * As listCalibrationsByDevice, without the exchanges a read of what is in force never shows,
   * and with each run's firmware. Left-joined to the version, so a run without one never hides
   * its calibration.
   */
  async listCalibrationSummariesByDevice(
    deviceId: string,
  ): Promise<Result<DeviceCalibrationSummaryDto[]>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          calibration: deviceCalibrations,
          run: {
            inputSource: calibrationRuns.inputSource,
            firmwareVersion: calibrationRuns.firmwareVersion,
            createdAt: calibrationRuns.createdAt,
          },
          version: {
            id: calibrationDefinitionVersions.id,
            minFirmwareVersion: calibrationDefinitionVersions.minFirmwareVersion,
            maxFirmwareVersion: calibrationDefinitionVersions.maxFirmwareVersion,
          },
        })
        .from(deviceCalibrations)
        .innerJoin(calibrationRuns, eq(deviceCalibrations.runId, calibrationRuns.id))
        .leftJoin(
          calibrationDefinitionVersions,
          eq(calibrationRuns.definitionVersionId, calibrationDefinitionVersions.id),
        )
        .where(eq(deviceCalibrations.deviceId, deviceId))
        .orderBy(desc(deviceCalibrations.validFrom));
      const writes = await this.writeSummariesByCalibration(
        this.database,
        rows.map(({ calibration }) => calibration.id),
      );

      return rows.map(({ calibration, run, version }) => ({
        ...this.parseCalibration(calibration, writes.get(calibration.id) ?? []),
        run: {
          ...run,
          versionRange:
            version === null
              ? null
              : {
                  minFirmwareVersion: version.minFirmwareVersion,
                  maxFirmwareVersion: version.maxFirmwareVersion,
                },
        },
      }));
    });
  }

  async findCalibrationById(calibrationId: string): Promise<Result<DeviceCalibrationDto | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select()
        .from(deviceCalibrations)
        .where(eq(deviceCalibrations.id, calibrationId));
      return (await this.withWrites(this.database, rows)).at(0) ?? null;
    });
  }

  /** What this person's approval of the run applied, whether or not a later one superseded it. */
  async findCalibrationApprovedBy(
    runId: string,
    approvedBy: string,
  ): Promise<Result<DeviceCalibrationDto | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select()
        .from(deviceCalibrations)
        .where(
          and(eq(deviceCalibrations.runId, runId), eq(deviceCalibrations.approvedBy, approvedBy)),
        );
      return (await this.withWrites(this.database, rows)).at(0) ?? null;
    });
  }

  /**
   * Logs the write and updates the calibration in one transaction. The calibration counts
   * as written once every block it applied has verified in some write, and the write that
   * completes that fixes the written time and serial for good. The calibration's own
   * results, verification and the run's post-write state follow the latest report.
   */
  async markWritten(
    calibrationId: string,
    report: WriteReportDto,
  ): Promise<Result<DeviceCalibrationDto>> {
    const { writeId, reportedBy, writeResults, exchanges, postInfo, verification, reportedSerial } =
      report;
    return tryCatch(async () => {
      return this.database.transaction(async (tx) => {
        // Locked so two reports arriving together cannot both complete the write, and an
        // approval that superseded the row since the caller read it is seen here.
        const [current] = await tx
          .select()
          .from(deviceCalibrations)
          .where(eq(deviceCalibrations.id, calibrationId))
          .for("update");
        if (current.supersededAt !== null) {
          throw AppError.reason(
            "A later approval on this device superseded this calibration",
            "CALIBRATION_SUPERSEDED",
            { supersededAt: current.supersededAt.toISOString() },
            StatusCodes.CONFLICT,
          );
        }

        // A write is logged once: a later report of the same write, such as a retry or the
        // report of its check, leaves its entry as it was.
        const inserted = await tx
          .insert(deviceCalibrationWrites)
          .values({
            calibrationId,
            writeId,
            reportedBy,
            reportedSerial: reportedSerial ?? null,
            results: writeResults,
            exchanges,
          })
          .onConflictDoNothing({
            target: [deviceCalibrationWrites.calibrationId, deviceCalibrationWrites.writeId],
          })
          .returning({ id: deviceCalibrationWrites.id });
        const isNewWrite = inserted.length > 0;
        const writes =
          (await this.writesByCalibration(tx, [calibrationId])).get(calibrationId) ?? [];

        const blockWrittenAt = this.blockWrittenAt(
          zAppliedCalibrationBlocks.parse(current.blocks),
          writes,
        );
        const completesWrite =
          isNewWrite &&
          current.writtenToDeviceAt === null &&
          Object.values(blockWrittenAt).every((writtenAt) => writtenAt !== null);

        const rows = await tx
          .update(deviceCalibrations)
          .set({
            writeResults,
            verification: verification ?? null,
            // now() is fixed for the transaction, so this is the entry's own reported_at.
            ...(completesWrite && {
              writtenToDeviceAt: sql`(now() AT TIME ZONE 'UTC')`,
              writtenSerial: reportedSerial ?? null,
            }),
          })
          .where(eq(deviceCalibrations.id, calibrationId))
          .returning();
        const applied = this.parseCalibration(rows[0], writes);

        if (postInfo) {
          await tx
            .update(calibrationRuns)
            .set({ postInfo })
            .where(eq(calibrationRuns.id, applied.runId));
        }
        return applied;
      });
    });
  }

  private selectWithVersion() {
    return this.database
      .select({
        run: calibrationRuns,
        definitionVersion: calibrationDefinitionVersions.version,
      })
      .from(calibrationRuns)
      .leftJoin(
        calibrationDefinitionVersions,
        eq(calibrationRuns.definitionVersionId, calibrationDefinitionVersions.id),
      );
  }

  private async withVersion(runId: string): Promise<CalibrationRunWithVersionDto> {
    const rows = await this.selectWithVersion().where(eq(calibrationRuns.id, runId));
    return this.parseRun(rows[0]);
  }

  /** jsonb columns come back untyped; the contract schemas are the narrowing gate. */
  private parseRun(row: {
    run: typeof calibrationRuns.$inferSelect;
    definitionVersion: number | null;
  }): CalibrationRunWithVersionDto {
    return {
      ...row.run,
      definitionVersion: row.definitionVersion,
      payload: row.run.payload == null ? null : zCalibrationRunPayload.parse(row.run.payload),
      ...this.parseRunRecords(row.run),
    };
  }

  /** The records every read of a run narrows, whether or not it carries the readings. */
  private parseRunRecords(run: Omit<typeof calibrationRuns.$inferSelect, "payload">) {
    return {
      params: run.params == null ? null : zCalibrationRunParams.parse(run.params),
      blocks: run.blocks == null ? null : zCalibrationBlocks.parse(run.blocks),
      skippedSeries: run.skippedSeries == null ? null : zSkippedSeriesList.parse(run.skippedSeries),
      instruments:
        run.instruments == null ? null : zRecordedBenchInstrumentList.parse(run.instruments),
      unitName: run.unitName == null ? null : zUnitNameWrite.parse(run.unitName),
      preInfo: this.asRecordOrNull(run.preInfo),
      postInfo: this.asRecordOrNull(run.postInfo),
    };
  }

  /** One query for the logs of every row, so a device's history costs two reads, not one per row. */
  private async withWrites(
    db: DbOrTx,
    rows: (typeof deviceCalibrations.$inferSelect)[],
  ): Promise<DeviceCalibrationDto[]> {
    const writes = await this.writesByCalibration(
      db,
      rows.map((row) => row.id),
    );
    return rows.map((row) => this.parseCalibration(row, writes.get(row.id) ?? []));
  }

  /** Each calibration's writes, oldest first. */
  private async writesByCalibration(
    db: DbOrTx,
    calibrationIds: string[],
  ): Promise<Map<string, DeviceCalibrationWriteDto[]>> {
    if (calibrationIds.length === 0) {
      return new Map();
    }

    // Left-joined, so a reporter without a profile never hides the write.
    const rows = await db
      .select({
        ...getTableColumns(deviceCalibrationWrites),
        reporterFirstName: getAnonymizedFirstName(),
        reporterLastName: getAnonymizedLastName(),
      })
      .from(deviceCalibrationWrites)
      .leftJoin(profiles, eq(deviceCalibrationWrites.reportedBy, profiles.userId))
      .where(inArray(deviceCalibrationWrites.calibrationId, calibrationIds))
      .orderBy(asc(deviceCalibrationWrites.reportedAt));

    return this.groupByCalibration(
      rows,
      ({ exchanges, reporterFirstName, reporterLastName, ...write }) => ({
        ...this.parseWriteSummary(write),
        reportedByName: this.nameOf(write.reportedBy, reporterFirstName, reporterLastName),
        exchanges: exchanges == null ? null : zCalibrationWriteExchanges.parse(exchanges),
      }),
    );
  }

  /** Each calibration's writes, oldest first, without their exchanges. */
  private async writeSummariesByCalibration(
    db: DbOrTx,
    calibrationIds: string[],
  ): Promise<Map<string, DeviceCalibrationWriteSummaryDto[]>> {
    if (calibrationIds.length === 0) {
      return new Map();
    }

    const rows = await db
      .select(writeSummaryColumns)
      .from(deviceCalibrationWrites)
      .where(inArray(deviceCalibrationWrites.calibrationId, calibrationIds))
      .orderBy(asc(deviceCalibrationWrites.reportedAt));

    return this.groupByCalibration(rows, (write) => this.parseWriteSummary(write));
  }

  /** Rows keyed by their calibration, each list in the order it was read. */
  private groupByCalibration<Row extends { calibrationId: string }, Entry>(
    rows: Row[],
    parse: (row: Row) => Entry,
  ): Map<string, Entry[]> {
    const byCalibration = new Map<string, Entry[]>();
    for (const row of rows) {
      const entries = byCalibration.get(row.calibrationId) ?? [];
      entries.push(parse(row));
      byCalibration.set(row.calibrationId, entries);
    }
    return byCalibration;
  }

  private parseWriteSummary({
    calibrationId: _calibrationId,
    writeId: _writeId,
    ...write
  }: Omit<
    typeof deviceCalibrationWrites.$inferSelect,
    "exchanges"
  >): DeviceCalibrationWriteSummaryDto {
    return { ...write, results: zCalibrationWriteResults.parse(write.results) };
  }

  /** A block's quality record is free-form; R² is read where the fit reported it as a number. */
  private summariseBlocks(blocks: CalibrationBlocks): Record<string, CalibrationRunBlockSummary> {
    return Object.fromEntries(
      Object.entries(blocks).map(([name, block]) => [
        name,
        {
          status: block.status,
          coefficients: block.coefficients ?? null,
          r2: typeof block.quality?.r2 === "number" ? block.quality.r2 : null,
        },
      ]),
    );
  }

  /** Built as a creator's name is; nobody is named where no person was recorded. */
  private nameOf(userId: string | null, firstName: string, lastName: string): string | null {
    if (userId === null) {
      return null;
    }
    return firstName && lastName ? `${firstName} ${lastName}` : null;
  }

  /** A block is written from the first report in which it verified, whatever later reports say. */
  private blockWrittenAt(
    blocks: AppliedCalibrationBlocks,
    writes: DeviceCalibrationWriteSummaryDto[],
  ): Record<string, Date | null> {
    return Object.fromEntries(
      Object.keys(blocks).map((name) => [
        name,
        writes.find((write) => name in write.results && write.results[name].verified)?.reportedAt ??
          null,
      ]),
    );
  }

  private parseCalibration<Write extends DeviceCalibrationWriteSummaryDto>(
    row: typeof deviceCalibrations.$inferSelect,
    writes: Write[],
  ): Omit<DeviceCalibrationDto, "writes"> & { writes: Write[] } {
    const blocks = zAppliedCalibrationBlocks.parse(row.blocks);
    return {
      ...row,
      blocks,
      writeResults:
        row.writeResults == null ? null : zCalibrationWriteResults.parse(row.writeResults),
      verification:
        row.verification == null ? null : zCalibrationRunPayload.parse(row.verification),
      writes,
      blockWrittenAt: this.blockWrittenAt(blocks, writes),
    };
  }

  /** jsonb device-info dumps are free-form; anything non-object collapses to null. */
  private asRecordOrNull(value: unknown): Record<string, unknown> | null {
    const parsed = IotCalibrationRunRepository.FREE_RECORD.safeParse(value);
    return parsed.success ? parsed.data : null;
  }

  private static readonly FREE_RECORD = z.record(z.string(), z.unknown());
}
