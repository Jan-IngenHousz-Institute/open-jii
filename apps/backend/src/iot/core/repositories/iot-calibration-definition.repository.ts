import { Injectable, Inject } from "@nestjs/common";

import { zCaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type {
  CaptureProcedure,
  RigDeclarationRef,
} from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import {
  zCalibrationFamily,
  zCalibrationOutputSchema,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { UpdateCalibrationDefinitionBody } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  and,
  calibrationDefinitionVersions,
  calibrationDefinitions,
  calibrationRuns,
  deleteResourceGrants,
  desc,
  ensurePersonalOrganization,
  eq,
  exists,
  getTableColumns,
  gte,
  inArray,
  isNull,
  max,
  notExists,
  profiles,
  sql,
} from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { Result, failure, success, tryCatch } from "../../../common/utils/fp-utils";
import { owningOrganizationNameSql } from "../../../common/utils/owning-organization";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import { accessibleResourceCondition } from "../../../common/utils/resource-access-scope";
import { rankedSearch, resourceColumns } from "../../../common/utils/search-listing";
import { lockStaffedResource, seedCreatorControl } from "../../../sharing/core/resource-staffing";
import type {
  CalibrationDefinitionDto,
  CalibrationDefinitionSummaryDto,
  CalibrationDefinitionVersionDto,
  CalibrationReleaseDto,
  CalibrationReleaseStateDto,
  CreateCalibrationDefinitionDto,
} from "../models/iot-calibration.model";

const { searchVector: _searchVector, ...definitionColumns } =
  getTableColumns(calibrationDefinitions);

// The script and the procedure run to tens of kilobytes, so a list leaves them in the table.
const {
  captureProcedure: _captureProcedure,
  script: _script,
  outputSchema: _outputSchema,
  minFirmwareVersion: _minFirmwareVersion,
  maxFirmwareVersion: _maxFirmwareVersion,
  ...summaryColumns
} = definitionColumns;

const {
  captureProcedure: _releasedProcedure,
  script: _releasedScript,
  outputSchema: _releasedOutputSchema,
  ...releaseColumns
} = getTableColumns(calibrationDefinitionVersions);

interface DefinitionFilter {
  family?: CalibrationDefinitionDto["family"];
  organizationId?: string;
  search?: string;
  released?: boolean;
}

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
    options?: Omit<DefinitionFilter, "search">,
  ): Promise<Result<CalibrationDefinitionSummaryDto[]>> {
    return tryCatch(async () => {
      const { where, orderBy } = this.accessible(userId, options);
      const rows = await this.database
        .select(summaryColumns)
        .from(calibrationDefinitions)
        .where(where)
        .orderBy(...orderBy);
      const definitions = rows.map((row) => ({
        ...row,
        family: zCalibrationFamily.parse(row.family),
      }));

      const ids = definitions.map(({ id }) => id);
      const releases = await this.currentReleases(ids);
      const latest = await this.latestReleasedVersions(ids);
      return definitions.map((definition) => ({
        ...definition,
        ...this.releaseState(
          releases.get(definition.id) ?? null,
          latest.get(definition.id) ?? null,
        ),
      }));
    });
  }

  listing(userId: string, filter?: DefinitionFilter) {
    const { where, orderBy, score } = this.accessible(userId, filter);
    return this.database
      .select({ definition: definitionColumns, score })
      .from(calibrationDefinitions)
      .where(where)
      .orderBy(...orderBy);
  }

  private accessible(
    userId: string,
    { family, organizationId, search, released }: DefinitionFilter = {},
  ) {
    const scope = accessibleResourceCondition(
      resourceColumns(this.database, "calibration_definition", userId, !!search),
    );
    const { match, score } = rankedSearch(calibrationDefinitions, search);
    // Any release counts: while a new version is a draft, devices still run the released ones.
    const anyRelease = this.database
      .select({ id: calibrationDefinitionVersions.id })
      .from(calibrationDefinitionVersions)
      .where(eq(calibrationDefinitionVersions.definitionId, calibrationDefinitions.id));
    const releaseFilter = released ? exists(anyRelease) : notExists(anyRelease);
    return {
      score,
      where: and(
        scope,
        family ? eq(calibrationDefinitions.family, family) : undefined,
        organizationId ? eq(calibrationDefinitions.organizationId, organizationId) : undefined,
        released === undefined ? undefined : releaseFilter,
        match,
      ),
      orderBy: match
        ? [desc(score), calibrationDefinitions.id]
        : [desc(calibrationDefinitions.createdAt)],
    };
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
   * Edits the definition only while it is a draft. The guard is part of the statement, and
   * the row lock taken first is the one a release takes, so the statement reads any release
   * that committed while it waited. Null means not found or released; the caller tells them
   * apart.
   */
  async update(
    definitionId: string,
    changes: UpdateCalibrationDefinitionBody,
  ): Promise<Result<CalibrationDefinitionDto | null>> {
    return tryCatch(async () => {
      return this.database.transaction(async (tx) => {
        await tx
          .select({ id: calibrationDefinitions.id })
          .from(calibrationDefinitions)
          .where(eq(calibrationDefinitions.id, definitionId))
          .for("update");

        const results = await tx
          .update(calibrationDefinitions)
          .set(changes)
          .where(
            and(
              eq(calibrationDefinitions.id, definitionId),
              notExists(
                tx
                  .select({ id: calibrationDefinitionVersions.id })
                  .from(calibrationDefinitionVersions)
                  .where(this.isCurrentVersion()),
              ),
            ),
          )
          .returning();
        return results.length > 0 ? this.parseRows(results)[0] : null;
      });
    });
  }

  /**
   * Copies the draft into a version row that never changes. The definition row is locked so
   * an edit in flight lands before the copy or is refused after it. Null means not found; a
   * version already released fails on the unique key.
   */
  async release(
    definitionId: string,
    userId: string,
  ): Promise<Result<CalibrationDefinitionVersionDto | null>> {
    return tryCatch(async () => {
      return this.database.transaction(async (tx) => {
        const definitions = await tx
          .select()
          .from(calibrationDefinitions)
          .where(eq(calibrationDefinitions.id, definitionId))
          .for("update");
        if (definitions.length === 0) {
          return null;
        }
        const definition = definitions[0];

        const [version] = await tx
          .insert(calibrationDefinitionVersions)
          .values({
            definitionId,
            version: definition.version,
            captureProcedure: definition.captureProcedure,
            script: definition.script,
            outputSchema: definition.outputSchema,
            minFirmwareVersion: definition.minFirmwareVersion,
            maxFirmwareVersion: definition.maxFirmwareVersion,
            createdBy: userId,
          })
          .returning();
        return this.parseVersion(version);
      });
    });
  }

  /**
   * Opens the next version as a draft. Raising the number leaves it without a version row, and
   * the row still holds the latest release, which is what the draft starts from. The lock is the
   * one release and edit take, so the three cannot cross. A calibration has at most one draft, so
   * on a draft nothing changes. Null means not found.
   */
  async openDraft(definitionId: string): Promise<Result<CalibrationDefinitionDto | null>> {
    return tryCatch(async () => {
      return this.database.transaction(async (tx) => {
        const locked = await tx
          .select(definitionColumns)
          .from(calibrationDefinitions)
          .where(eq(calibrationDefinitions.id, definitionId))
          .for("update");
        if (locked.length === 0) {
          return null;
        }

        const raised = await tx
          .update(calibrationDefinitions)
          .set({ version: sql`${calibrationDefinitions.version} + 1` })
          .where(
            and(
              eq(calibrationDefinitions.id, definitionId),
              exists(
                tx
                  .select({ id: calibrationDefinitionVersions.id })
                  .from(calibrationDefinitionVersions)
                  .where(this.isCurrentVersion()),
              ),
            ),
          )
          .returning();
        return this.parseRows(raised.length > 0 ? raised : locked)[0];
      });
    });
  }

  /**
   * Every released version of the definition, the highest number first, without what it runs:
   * number, range, date and releaser decide which one applies, and `findRelease` reads that one.
   */
  async listReleases(definitionId: string): Promise<Result<CalibrationReleaseDto[]>> {
    const releases = await this.listReleasesOf([definitionId]);
    if (releases.isFailure()) {
      return failure(releases.error);
    }

    return success(releases.value.get(definitionId) ?? []);
  }

  /** The same of several definitions; one that was never released is not in the map. */
  async listReleasesOf(
    definitionIds: string[],
  ): Promise<Result<Map<string, CalibrationReleaseDto[]>>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          version: releaseColumns,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
        })
        .from(calibrationDefinitionVersions)
        .leftJoin(profiles, eq(calibrationDefinitionVersions.createdBy, profiles.userId))
        .where(inArray(calibrationDefinitionVersions.definitionId, definitionIds))
        .orderBy(desc(calibrationDefinitionVersions.version));

      const byDefinition = new Map<string, CalibrationReleaseDto[]>();
      for (const row of rows) {
        const releases = byDefinition.get(row.version.definitionId) ?? [];
        releases.push(this.namedRelease(row));
        byDefinition.set(row.version.definitionId, releases);
      }
      return byDefinition;
    });
  }

  /** The capture procedures of these versions, by version id. */
  async findCaptureProcedures(
    versionIds: string[],
  ): Promise<Result<Map<string, CaptureProcedure>>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          id: calibrationDefinitionVersions.id,
          captureProcedure: calibrationDefinitionVersions.captureProcedure,
        })
        .from(calibrationDefinitionVersions)
        .where(inArray(calibrationDefinitionVersions.id, versionIds));
      return new Map(
        rows.map(({ id, captureProcedure }) => [id, zCaptureProcedure.parse(captureProcedure)]),
      );
    });
  }

  /** Whether the rig of any released version names this revision of a declared instrument. */
  async isNamedByReleasedRig(
    definitionId: string,
    { id, revision }: RigDeclarationRef,
  ): Promise<Result<boolean>> {
    const rigNamingIt = JSON.stringify({ instruments: [{ declaration: { id, revision } }] });
    return tryCatch(async () => {
      const rows = await this.database
        .select({ id: calibrationDefinitionVersions.id })
        .from(calibrationDefinitionVersions)
        .where(
          and(
            eq(calibrationDefinitionVersions.definitionId, definitionId),
            sql`${calibrationDefinitionVersions.captureProcedure} @> ${rigNamingIt}::jsonb`,
          ),
        )
        .limit(1);
      return rows.length > 0;
    });
  }

  /** One released version by its number; null when that number is not released. */
  async findRelease(
    definitionId: string,
    version: number,
  ): Promise<Result<CalibrationDefinitionVersionDto | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select()
        .from(calibrationDefinitionVersions)
        .where(
          and(
            eq(calibrationDefinitionVersions.definitionId, definitionId),
            eq(calibrationDefinitionVersions.version, version),
          ),
        );
      return rows.length > 0 ? this.parseVersion(rows[0]) : null;
    });
  }

  /** The version a run recorded. */
  async findVersionById(
    versionId: string,
  ): Promise<Result<CalibrationDefinitionVersionDto | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select()
        .from(calibrationDefinitionVersions)
        .where(eq(calibrationDefinitionVersions.id, versionId));
      return rows.length > 0 ? this.parseVersion(rows[0]) : null;
    });
  }

  /** The version row of the definition's current version; null while it is a draft. */
  async findCurrentRelease(definitionId: string): Promise<Result<CalibrationReleaseDto | null>> {
    return tryCatch(async () => {
      const releases = await this.currentReleases([definitionId]);
      return releases.get(definitionId) ?? null;
    });
  }

  /** The highest released number; null until the first release. */
  async findLatestReleasedVersion(definitionId: string): Promise<Result<number | null>> {
    return tryCatch(async () => {
      const latest = await this.latestReleasedVersions([definitionId]);
      return latest.get(definitionId) ?? null;
    });
  }

  /** A definition a run points at cannot be deleted: the run would lose what it ran. */
  async countRuns(definitionId: string): Promise<Result<number>> {
    return tryCatch(async () => {
      const [row] = await this.database
        .select({ runs: sql<number>`count(*)::int` })
        .from(calibrationRuns)
        .where(eq(calibrationRuns.definitionId, definitionId));
      return row.runs;
    });
  }

  /**
   * The open draft's test runs: runs with no version that no release came at or after. A test
   * run from before the latest release tried an earlier draft.
   */
  async countTestRuns(definitionId: string): Promise<Result<number>> {
    return tryCatch(async () => {
      const [row] = await this.database
        .select({ runs: sql<number>`count(*)::int` })
        .from(calibrationRuns)
        .where(
          and(
            eq(calibrationRuns.definitionId, definitionId),
            isNull(calibrationRuns.definitionVersionId),
            notExists(
              this.database
                .select({ id: calibrationDefinitionVersions.id })
                .from(calibrationDefinitionVersions)
                .where(
                  and(
                    eq(calibrationDefinitionVersions.definitionId, definitionId),
                    gte(calibrationDefinitionVersions.createdAt, calibrationRuns.createdAt),
                  ),
                ),
            ),
          ),
        );
      return row.runs;
    });
  }

  releaseState(
    release: CalibrationReleaseDto | null,
    latestReleasedVersion: number | null,
  ): CalibrationReleaseStateDto {
    return {
      isDraft: release === null,
      releasedAt: release?.createdAt ?? null,
      releasedBy: release?.createdBy ?? null,
      releasedByName: release?.releasedByName,
      latestReleasedVersion,
    };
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

  /** Correlates with the outer definition row: its version has a release row. */
  private isCurrentVersion() {
    return and(
      eq(calibrationDefinitionVersions.definitionId, calibrationDefinitions.id),
      eq(calibrationDefinitionVersions.version, calibrationDefinitions.version),
    );
  }

  private async latestReleasedVersions(definitionIds: string[]): Promise<Map<string, number>> {
    if (definitionIds.length === 0) {
      return new Map();
    }

    const rows = await this.database
      .select({
        definitionId: calibrationDefinitionVersions.definitionId,
        version: max(calibrationDefinitionVersions.version),
      })
      .from(calibrationDefinitionVersions)
      .where(inArray(calibrationDefinitionVersions.definitionId, definitionIds))
      .groupBy(calibrationDefinitionVersions.definitionId);
    // max() is typed nullable, though a group always holds a row.
    return new Map(
      rows.flatMap(({ definitionId, version }): [string, number][] =>
        version === null ? [] : [[definitionId, version]],
      ),
    );
  }

  /** Left-joined: a releaser without a profile must not read as a draft. */
  private async currentReleases(
    definitionIds: string[],
  ): Promise<Map<string, CalibrationReleaseDto>> {
    if (definitionIds.length === 0) {
      return new Map();
    }

    const rows = await this.database
      .select({
        version: releaseColumns,
        firstName: getAnonymizedFirstName(),
        lastName: getAnonymizedLastName(),
      })
      .from(calibrationDefinitionVersions)
      .innerJoin(calibrationDefinitions, this.isCurrentVersion())
      .leftJoin(profiles, eq(calibrationDefinitionVersions.createdBy, profiles.userId))
      .where(inArray(calibrationDefinitions.id, definitionIds));
    return new Map(rows.map((row) => [row.version.definitionId, this.namedRelease(row)]));
  }

  private namedRelease({
    version,
    firstName,
    lastName,
  }: {
    version: CalibrationReleaseDto;
    firstName: string;
    lastName: string;
  }): CalibrationReleaseDto {
    return {
      ...version,
      releasedByName: firstName && lastName ? `${firstName} ${lastName}` : undefined,
    };
  }

  private parseVersion(
    row: typeof calibrationDefinitionVersions.$inferSelect,
  ): CalibrationDefinitionVersionDto {
    return {
      ...row,
      captureProcedure: zCaptureProcedure.parse(row.captureProcedure),
      outputSchema: zCalibrationOutputSchema.parse(row.outputSchema),
    };
  }

  /** jsonb columns come back untyped; the contract schemas are the narrowing gate. */
  private parseRows(rows: Omit<typeof calibrationDefinitions.$inferSelect, "searchVector">[]) {
    return rows.map((row) => ({
      ...row,
      ...parseCalibrationDefinitionFields(row),
    }));
  }
}
