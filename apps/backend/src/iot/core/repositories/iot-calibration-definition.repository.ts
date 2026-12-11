import { Injectable, Inject } from "@nestjs/common";

import { zCaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import {
  zCalibrationFamily,
  zCalibrationOutputSchema,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { UpdateCalibrationDefinitionBody } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  and,
  calibrationDefinitions,
  calibrationRuns,
  deleteResourceGrants,
  desc,
  ensurePersonalOrganization,
  eq,
  getTableColumns,
  notExists,
  or,
  sql,
} from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";
import { ftsMatch, ftsRank, searchScore } from "../../../common/utils/fts";
import { owningOrganizationNameSql } from "../../../common/utils/owning-organization";
import { accessibleResourceCondition } from "../../../common/utils/resource-access-scope";
import { lockStaffedResource, seedCreatorControl } from "../../../sharing/core/resource-staffing";
import type {
  CalibrationDefinitionDto,
  CreateCalibrationDefinitionDto,
} from "../models/iot-calibration.model";

const { searchVector: _searchVector, ...definitionColumns } =
  getTableColumns(calibrationDefinitions);

interface CalibrationDefinitionFields {
  family: unknown;
  captureProcedure: unknown;
  outputSchema: unknown;
}

function parseCalibrationDefinitionFields(row: CalibrationDefinitionFields) {
  return {
    family: zCalibrationFamily.parse(row.family),
    captureProcedure: zCaptureProcedure.parse(row.captureProcedure),
    outputSchema: zCalibrationOutputSchema.parse(row.outputSchema),
  };
}

export function validateRawCalibrationSearchFields(row: CalibrationDefinitionFields): void {
  // The union returns these fields inside an object, so Drizzle cannot decode each column.
  parseCalibrationDefinitionFields({
    family: row.family,
    captureProcedure: definitionColumns.captureProcedure.mapFromDriverValue(row.captureProcedure),
    outputSchema: definitionColumns.outputSchema.mapFromDriverValue(row.outputSchema),
  });
}

@Injectable()
export class IotCalibrationDefinitionRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async create(
    dto: CreateCalibrationDefinitionDto,
    userId: string,
    targetOrganizationId?: string | null,
  ): Promise<Result<CalibrationDefinitionDto[]>> {
    return tryCatch(async () => {
      const organizationId =
        targetOrganizationId ?? (await ensurePersonalOrganization(this.database, { id: userId }));

      // One transaction so a definition never exists without the grant that owns it.
      return this.database.transaction(async (tx) => {
        const results = await tx
          .insert(calibrationDefinitions)
          .values({ ...dto, createdBy: userId, organizationId })
          .returning();

        await seedCreatorControl(
          tx,
          "calibration_definition",
          results[0].id,
          organizationId,
          userId,
        );

        return this.parseRows(results);
      });
    });
  }

  async listAccessible(
    userId: string,
    options?: { family?: CalibrationDefinitionDto["family"]; organizationId?: string },
  ): Promise<Result<CalibrationDefinitionDto[]>> {
    return tryCatch(async () => {
      const scope = accessibleResourceCondition({
        database: this.database,
        resourceType: "calibration_definition",
        resourceIdColumn: calibrationDefinitions.id,
        organizationIdColumn: calibrationDefinitions.organizationId,
        visibilityColumn: calibrationDefinitions.visibility,
        userId,
      });
      const visible = or(eq(calibrationDefinitions.createdBy, userId), scope);

      const filters = [visible];
      if (options?.family) {
        filters.push(eq(calibrationDefinitions.family, options.family));
      }
      if (options?.organizationId) {
        filters.push(eq(calibrationDefinitions.organizationId, options.organizationId));
      }

      const results = await this.database
        .select(definitionColumns)
        .from(calibrationDefinitions)
        .where(and(...filters))
        .orderBy(desc(calibrationDefinitions.createdAt));
      return this.parseRows(results);
    });
  }

  /**
   * Relevance-ranked search over the same rows `listAccessible` would return, so global
   * search can never surface a definition its caller cannot open.
   */
  async search(
    query: string,
    userId: string,
    limit: number,
  ): Promise<Result<(CalibrationDefinitionDto & { score: number })[]>> {
    return tryCatch(async () => {
      const results = await this.searchQuery(query, userId, limit);
      return results.map(({ score: rowScore, ...row }) => ({
        ...this.parseRows([row])[0],
        score: Number(rowScore),
      }));
    });
  }

  searchQuery(query: string, userId: string, limit: number) {
    const scope = accessibleResourceCondition({
      forSearch: true,
      database: this.database,
      resourceType: "calibration_definition",
      resourceIdColumn: calibrationDefinitions.id,
      organizationIdColumn: calibrationDefinitions.organizationId,
      visibilityColumn: calibrationDefinitions.visibility,
      userId,
    });
    const visible = or(eq(calibrationDefinitions.createdBy, userId), scope);

    // No related table to probe, so the tier term is zero and relevance alone orders these.
    const score = searchScore(
      ftsRank(calibrationDefinitions.searchVector, calibrationDefinitions.name, query),
      sql<number>`0::numeric`,
    );

    return this.database
      .select({ ...definitionColumns, score: score.as("score") })
      .from(calibrationDefinitions)
      .where(
        and(
          visible,
          ftsMatch(calibrationDefinitions.searchVector, calibrationDefinitions.name, query),
        ),
      )
      .orderBy((fields) => [desc(fields.score), calibrationDefinitions.id])
      .limit(limit);
  }

  // Authorization is enforced upstream by @CanAccess, not owner-scoped here.
  async findById(definitionId: string): Promise<Result<CalibrationDefinitionDto | null>> {
    return tryCatch(async () => {
      const results = await this.database
        .select({
          definition: definitionColumns,
          organizationName: owningOrganizationNameSql("calibration_definitions"),
        })
        .from(calibrationDefinitions)
        .where(eq(calibrationDefinitions.id, definitionId));
      if (results.length === 0) {
        return null;
      }

      const [parsed] = this.parseRows(results.map((row) => row.definition));
      return { ...parsed, organizationName: results[0].organizationName };
    });
  }

  /**
   * Edits the definition only while no run points at it. The guard is part of the
   * statement rather than a check before it, so a run recorded between the two cannot
   * slip an edit under what it appears to have done. Null means not found or frozen;
   * the caller tells them apart.
   */
  async update(
    definitionId: string,
    changes: UpdateCalibrationDefinitionBody,
  ): Promise<Result<CalibrationDefinitionDto | null>> {
    return tryCatch(async () => {
      const results = await this.database
        .update(calibrationDefinitions)
        .set(changes)
        .where(
          and(
            eq(calibrationDefinitions.id, definitionId),
            notExists(
              this.database
                .select({ id: calibrationRuns.id })
                .from(calibrationRuns)
                .where(eq(calibrationRuns.definitionId, definitionId)),
            ),
          ),
        )
        .returning();
      return results.length > 0 ? this.parseRows(results)[0] : null;
    });
  }

  /** A definition a run points at cannot be edited: the run would appear to have done something else. */
  async countRuns(definitionId: string): Promise<Result<number>> {
    return tryCatch(async () => {
      const [row] = await this.database
        .select({ runs: sql<number>`count(*)::int` })
        .from(calibrationRuns)
        .where(eq(calibrationRuns.definitionId, definitionId));
      return row.runs;
    });
  }

  /** Staffed like every shared resource: its grants go with it, under the lock a concurrent share takes. */
  async delete(definitionId: string): Promise<Result<CalibrationDefinitionDto[]>> {
    return tryCatch(async () => {
      const results = await this.database.transaction(async (tx) => {
        await lockStaffedResource(tx, "calibration_definition", definitionId, "update");

        await deleteResourceGrants(tx, "calibration_definition", definitionId);

        return tx
          .delete(calibrationDefinitions)
          .where(eq(calibrationDefinitions.id, definitionId))
          .returning();
      });
      return this.parseRows(results);
    });
  }

  /** jsonb columns come back untyped; the contract schemas are the narrowing gate. */
  private parseRows(rows: Omit<typeof calibrationDefinitions.$inferSelect, "searchVector">[]) {
    return rows.map((row) => ({
      ...row,
      ...parseCalibrationDefinitionFields(row),
    }));
  }
}
