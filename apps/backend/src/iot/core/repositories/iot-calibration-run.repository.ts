import { Injectable, Inject } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

import {
  blocksInForce,
  supersededBlocks,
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
  isNotNull,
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
  CalibrationDefinitionRunPointDto,
  CalibrationRunSummaryDto,
  CalibrationRunWithVersionDto,
  DeviceCalibrationDto,
  DeviceCalibrationSummaryDto,
  DeviceCalibrationWriteDto,
  DeviceCalibrationWriteSummaryDto,
  RecordedCalibrationDefinitionRunDto,
  RecordedCalibrationRunDetailDto,
} from "../models/iot-calibration.model";
import { visibleDeviceCondition } from "./iot-device.repository";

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

/** One calibration's runs on the devices the caller sees, test runs only when asked for. */
interface DefinitionRunsScope {
  definitionId: string;
  userId: string;
  testRuns: boolean;
}

/** One approval on a device as the rule of what is in force reads it. */
interface ApprovalDto {
  id: string;
  validFrom: Date;
  blocks: AppliedCalibrationBlocks;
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
   * One page of a calibration's runs, newest first, without the readings. Each block keeps only
   * its coefficients and R², and the write state comes from the run's approval.
   */
  async findPageByDefinition(
    scope: DefinitionRunsScope,
    page: number,
    pageSize: number,
  ): Promise<
    Result<{
      items: RecordedCalibrationDefinitionRunDto[];
      totalCount: number;
      testRunCount: number;
    }>
  > {
    return tryCatch(async () => {
      const requester = alias(profiles, "requester_profiles");
      const reviewer = alias(profiles, "reviewer_profiles");

      const listing = this.database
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
        .where(this.runsOf(scope))
        .orderBy(desc(calibrationRuns.createdAt), desc(calibrationRuns.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize);
      const [rows, counts] = await Promise.all([listing, this.countRunsOf(scope)]);

      const items = rows.map(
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
      return { items, ...counts };
    });
  }

  /** The newest of the same runs with each block's single numbers, and how many there are in all. */
  async findChartByDefinition(
    scope: DefinitionRunsScope,
    limit: number,
  ): Promise<Result<{ runs: CalibrationDefinitionRunPointDto[]; totalCount: number }>> {
    return tryCatch(async () => {
      const newest = this.database
        .select({
          id: calibrationRuns.id,
          deviceId: calibrationRuns.deviceId,
          deviceName: sql<string>`COALESCE(${iotDevices.name}, ${iotDevices.serialNumber})`,
          createdAt: calibrationRuns.createdAt,
          blocks: calibrationRuns.blocks,
        })
        .from(calibrationRuns)
        .innerJoin(iotDevices, eq(calibrationRuns.deviceId, iotDevices.id))
        .where(this.runsOf(scope))
        .orderBy(desc(calibrationRuns.createdAt), desc(calibrationRuns.id))
        .limit(limit);
      const [rows, { totalCount }] = await Promise.all([newest, this.countRunsOf(scope)]);

      return {
        runs: rows.map(({ blocks, ...run }) => ({
          ...run,
          blocks: blocks == null ? {} : this.plottableBlocks(zCalibrationBlocks.parse(blocks)),
        })),
        totalCount,
      };
    });
  }

  /**
   * One transaction: the new row replaces each block it holds, and an earlier calibration whose
   * last unverified block that takes away now counts as written.
   */
  async approve(
    runId: string,
    deviceId: string,
    blocks: AppliedCalibrationBlocks,
    reviewedBy: string,
  ): Promise<Result<DeviceCalibrationDto>> {
    return tryCatch(async () => {
      return this.database.transaction(async (tx) => {
        await this.lockDevice(tx, deviceId);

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

        const [inserted] = await tx
          .insert(deviceCalibrations)
          .values({ deviceId, runId, blocks, approvedBy: reviewedBy })
          .returning();

        const history = await this.calibrationRowsByDevice(tx, deviceId);
        const approvals = this.approvalsOf(history);
        await this.completeWrites(
          tx,
          history.filter((row) => row.writtenToDeviceAt === null),
          approvals,
        );

        return this.parseCalibration(inserted, [], approvals);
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

  /**
   * Everything approved on the device, newest first, with each run's firmware and without what
   * the unit printed at each write: that is tens of kilobytes a write, and `findCalibrationByRun`
   * reads it for one. Left-joined to the version, so a run without one never hides its calibration.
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
      const approvals = this.approvalsOf(rows.map(({ calibration }) => calibration));

      return rows.map(({ calibration, run, version }) => ({
        ...this.parseCalibration(calibration, writes.get(calibration.id) ?? [], approvals),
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
      return this.withHistory(rows.at(0));
    });
  }

  /** What the run's approval applied, with every write whole; null for a run nobody approved. */
  async findCalibrationByRun(runId: string): Promise<Result<DeviceCalibrationDto | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select()
        .from(deviceCalibrations)
        .where(eq(deviceCalibrations.runId, runId));
      return this.withHistory(rows.at(0));
    });
  }

  /** The device a run was recorded on, which is what decides who may read it. */
  async findDeviceIdByRun(runId: string): Promise<Result<string | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ deviceId: calibrationRuns.deviceId })
        .from(calibrationRuns)
        .where(eq(calibrationRuns.id, runId));
      return rows.at(0)?.deviceId ?? null;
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
      return this.withHistory(rows.at(0));
    });
  }

  /**
   * Logs the write and updates the calibration in one transaction. The calibration counts as
   * written once every block of it still in force has verified in some write, and the write that
   * completes that fixes the written time and serial for good. A block a later approval replaced
   * stays as it was; the entry alone says it was written again. The verification and the run's
   * post-write state follow the latest report.
   */
  async markWritten(
    calibrationId: string,
    report: WriteReportDto,
  ): Promise<Result<DeviceCalibrationDto>> {
    const { writeId, reportedBy, writeResults, exchanges, postInfo, verification, reportedSerial } =
      report;
    return tryCatch(async () => {
      return this.database.transaction(async (tx) => {
        const [{ deviceId }] = await tx
          .select({ deviceId: deviceCalibrations.deviceId })
          .from(deviceCalibrations)
          .where(eq(deviceCalibrations.id, calibrationId));
        await this.lockDevice(tx, deviceId);

        // Read behind the lock, so an approval that replaced its blocks since the caller read
        // it is seen, and two reports arriving together cannot both complete the write.
        const [stored] = await tx
          .select()
          .from(deviceCalibrations)
          .where(eq(deviceCalibrations.id, calibrationId));
        const approvals = await this.approvalsByDevice(tx, deviceId);
        const current = this.parseCalibration(stored, [], approvals);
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
        await tx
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
          });
        const writes =
          (await this.writesByCalibration(tx, [calibrationId])).get(calibrationId) ?? [];

        const inForce = blocksInForce(current);
        const resultsInForce = Object.entries(writeResults).filter(([name]) => name in inForce);
        const rows = await tx
          .update(deviceCalibrations)
          .set({
            writeResults: { ...current.writeResults, ...Object.fromEntries(resultsInForce) },
            verification: verification ?? null,
            ...this.completedWrite(this.parseCalibration(stored, writes, approvals)),
          })
          .where(eq(deviceCalibrations.id, calibrationId))
          .returning();
        const applied = this.parseCalibration(rows[0], writes, approvals);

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

  /** Correlates with the joined `iot_devices` row, so the page and its counts apply one rule. */
  private runsOf({ definitionId, userId, testRuns }: DefinitionRunsScope) {
    return and(
      eq(calibrationRuns.definitionId, definitionId),
      testRuns ? undefined : isNotNull(calibrationRuns.definitionVersionId),
      visibleDeviceCondition(this.database, userId),
    );
  }

  /** The test runs are counted whether or not the scope lists them, to say how many it leaves out. */
  private async countRunsOf(
    scope: DefinitionRunsScope,
  ): Promise<{ totalCount: number; testRunCount: number }> {
    const [counts] = await this.database
      .select({
        released: sql<number>`count(${calibrationRuns.definitionVersionId})::int`,
        all: sql<number>`count(*)::int`,
      })
      .from(calibrationRuns)
      .innerJoin(iotDevices, eq(calibrationRuns.deviceId, iotDevices.id))
      .where(this.runsOf({ ...scope, testRuns: true }));
    return {
      totalCount: scope.testRuns ? counts.all : counts.released,
      testRunCount: counts.all - counts.released,
    };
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

  /**
   * One lock for one device's record, held until commit: of two approvals the second reads what
   * the first left, and a write report sees an approval whole or not at all. It is not the lock
   * a foreign key waits for, so a run of the device can still be recorded meanwhile.
   */
  private async lockDevice(tx: DbOrTx, deviceId: string): Promise<void> {
    await tx
      .select({ id: iotDevices.id })
      .from(iotDevices)
      .where(eq(iotDevices.id, deviceId))
      .for("no key update");
  }

  /** One calibration, held against everything its device approved since. */
  private async withHistory(
    row: typeof deviceCalibrations.$inferSelect | undefined,
  ): Promise<DeviceCalibrationDto | null> {
    if (row === undefined) {
      return null;
    }
    const approvals = await this.approvalsByDevice(this.database, row.deviceId);
    const writes = await this.writesByCalibration(this.database, [row.id]);
    return this.parseCalibration(row, writes.get(row.id) ?? [], approvals);
  }

  private calibrationRowsByDevice(db: DbOrTx, deviceId: string) {
    return db
      .select()
      .from(deviceCalibrations)
      .where(eq(deviceCalibrations.deviceId, deviceId))
      .orderBy(desc(deviceCalibrations.validFrom));
  }

  /** Only what the rule of what is in force reads, however much each calibration verified. */
  private async approvalsByDevice(db: DbOrTx, deviceId: string): Promise<ApprovalDto[]> {
    const rows = await db
      .select({
        id: deviceCalibrations.id,
        validFrom: deviceCalibrations.validFrom,
        blocks: deviceCalibrations.blocks,
      })
      .from(deviceCalibrations)
      .where(eq(deviceCalibrations.deviceId, deviceId))
      .orderBy(desc(deviceCalibrations.validFrom));
    return this.approvalsOf(rows);
  }

  private approvalsOf(
    rows: Pick<typeof deviceCalibrations.$inferSelect, "id" | "validFrom" | "blocks">[],
  ): ApprovalDto[] {
    return rows.map(({ id, validFrom, blocks }) => ({
      id,
      validFrom,
      blocks: zAppliedCalibrationBlocks.parse(blocks),
    }));
  }

  /** An approval can replace the only blocks that never verified, which completes the write of the rest. */
  private async completeWrites(
    tx: DbOrTx,
    unwritten: (typeof deviceCalibrations.$inferSelect)[],
    approvals: ApprovalDto[],
  ): Promise<void> {
    const writes = await this.writeSummariesByCalibration(
      tx,
      unwritten.map((row) => row.id),
    );
    for (const row of unwritten) {
      const calibration = this.parseCalibration(row, writes.get(row.id) ?? [], approvals);
      const completed = this.completedWrite(calibration);
      if (completed !== undefined) {
        await tx.update(deviceCalibrations).set(completed).where(eq(deviceCalibrations.id, row.id));
      }
    }
  }

  /**
   * What a calibration records once its blocks in force have all verified: the time and serial
   * of the write that verified the last of them. Undefined while one waits, and once it is set.
   */
  private completedWrite(calibration: Omit<DeviceCalibrationSummaryDto, "run">) {
    const inForce = Object.keys(blocksInForce(calibration));
    if (calibration.writtenToDeviceAt !== null || inForce.length === 0) {
      return undefined;
    }

    const completing = calibration.writes.find((_, index) => {
      const soFar = calibration.writes.slice(0, index + 1);
      return inForce.every((name) => soFar.some((write) => this.hasVerified(write, name)));
    });
    if (completing === undefined) {
      return undefined;
    }
    return {
      // Read in SQL, since a Date would cut the entry's own time to milliseconds.
      writtenToDeviceAt: sql`(SELECT ${deviceCalibrationWrites.reportedAt} FROM ${deviceCalibrationWrites} WHERE ${deviceCalibrationWrites.id} = ${completing.id})`,
      writtenSerial: completing.reportedSerial,
    };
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

    return this.groupByCalibration(rows, ({ exchanges, ...write }) => ({
      ...this.parseWriteSummary(write),
      exchanges: exchanges == null ? null : zCalibrationWriteExchanges.parse(exchanges),
    }));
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
      .select({
        ...writeSummaryColumns,
        reporterFirstName: getAnonymizedFirstName(),
        reporterLastName: getAnonymizedLastName(),
      })
      .from(deviceCalibrationWrites)
      .leftJoin(profiles, eq(deviceCalibrationWrites.reportedBy, profiles.userId))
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
    reporterFirstName,
    reporterLastName,
    ...write
  }: Omit<typeof deviceCalibrationWrites.$inferSelect, "exchanges"> & {
    reporterFirstName: string;
    reporterLastName: string;
  }): DeviceCalibrationWriteSummaryDto {
    return {
      ...write,
      reportedByName: this.nameOf(write.reportedBy, reporterFirstName, reporterLastName),
      results: zCalibrationWriteResults.parse(write.results),
    };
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

  /** A line draws one number per run, so a coefficient per channel is left out; its block stays. */
  private plottableBlocks(blocks: CalibrationBlocks): Record<string, Record<string, number>> {
    return Object.fromEntries(
      Object.entries(blocks).map(([name, block]) => [
        name,
        Object.fromEntries(
          Object.entries(block.coefficients ?? {}).filter(
            (coefficient): coefficient is [string, number] => typeof coefficient[1] === "number",
          ),
        ),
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

  /**
   * A block is written from the first report in which it verified, whatever later reports say.
   * One made after a later approval replaced the block says nothing about it.
   */
  private blockWrittenAt(
    blockSupersededAt: Record<string, Date | null>,
    writes: DeviceCalibrationWriteSummaryDto[],
  ): Record<string, Date | null> {
    return Object.fromEntries(
      Object.entries(blockSupersededAt).map(([name, supersededAt]) => {
        const verified = writes.find((write) => this.hasVerified(write, name));
        const isInTime =
          verified !== undefined && (supersededAt === null || verified.reportedAt < supersededAt);
        return [name, isInTime ? verified.reportedAt : null];
      }),
    );
  }

  private hasVerified(write: DeviceCalibrationWriteSummaryDto, name: string): boolean {
    return name in write.results && write.results[name].verified;
  }

  private parseCalibration<Write extends DeviceCalibrationWriteSummaryDto>(
    row: typeof deviceCalibrations.$inferSelect,
    writes: Write[],
    approvals: ApprovalDto[],
  ): Omit<DeviceCalibrationDto, "writes"> & { writes: Write[] } {
    const blocks = zAppliedCalibrationBlocks.parse(row.blocks);
    const later = approvals.slice(
      0,
      approvals.findIndex((approval) => approval.id === row.id),
    );
    const blockSupersededAt = supersededBlocks(blocks, later);
    return {
      ...row,
      blocks,
      writeResults:
        row.writeResults == null ? null : zCalibrationWriteResults.parse(row.writeResults),
      verification:
        row.verification == null ? null : zCalibrationRunPayload.parse(row.verification),
      writes,
      supersededAt: this.lastSuperseded(blockSupersededAt),
      blockSupersededAt,
      blockWrittenAt: this.blockWrittenAt(blockSupersededAt, writes),
    };
  }

  /** A calibration is superseded with the last of its blocks. */
  private lastSuperseded(blockSupersededAt: Record<string, Date | null>): Date | null {
    const times = Object.values(blockSupersededAt);
    const replaced = times.filter((time) => time !== null);
    return replaced.length < times.length
      ? null
      : replaced.reduce((last, time) => (time > last ? time : last));
  }

  /** jsonb device-info dumps are free-form; anything non-object collapses to null. */
  private asRecordOrNull(value: unknown): Record<string, unknown> | null {
    const parsed = IotCalibrationRunRepository.FREE_RECORD.safeParse(value);
    return parsed.success ? parsed.data : null;
  }

  private static readonly FREE_RECORD = z.record(z.string(), z.unknown());
}
