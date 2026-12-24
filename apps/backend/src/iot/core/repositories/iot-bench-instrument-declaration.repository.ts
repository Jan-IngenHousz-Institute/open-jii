import { Inject, Injectable } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";

import { zBenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { RigDeclarationRef } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import {
  and,
  benchInstrumentDeclarationRevisions,
  benchInstrumentDeclarations,
  desc,
  ensurePersonalOrganization,
  eq,
  getTableColumns,
  inArray,
  organizationMembers,
  organizations,
  sql,
} from "@repo/database";
import type { DbOrTx, DatabaseInstance } from "@repo/database";

import { AppError, Result, tryCatch } from "../../../common/utils/fp-utils";
import { owningOrganizationNameSql } from "../../../common/utils/owning-organization";
import type {
  BenchInstrumentDeclarationDto,
  BenchInstrumentDeclarationRevisionDto,
  BenchInstrumentDeclarationRevisionSummaryDto,
  CalibrationRigDeclarationDto,
} from "../models/iot-bench-instrument-declaration.model";

type DeclarationRow = Omit<typeof benchInstrumentDeclarations.$inferSelect, "organizationId"> & {
  organizationId: string;
};
type RevisionRow = typeof benchInstrumentDeclarationRevisions.$inferSelect;

/** One refusal for a declaration that does not exist and for one the caller may not see. */
export const DECLARATION_NOT_FOUND_MESSAGE = "Bench instrument declaration not found";

/** One refusal for another organization's revision, one that does not exist, and a non-member. */
export const RIG_DECLARATION_OUTSIDE_ORGANIZATION_MESSAGE =
  "A rig role names a declared instrument you cannot choose in this calibration's organization";

/** Read with the organization joined, so a declaration that lost its own is never among them. */
const OWNED_DECLARATION = {
  ...getTableColumns(benchInstrumentDeclarations),
  organizationId: organizations.id,
};

const DECLARATION_WITH_REVISION = {
  declaration: OWNED_DECLARATION,
  revision: benchInstrumentDeclarationRevisions,
};

/**
 * A declaration's content lives in its revisions, which are only ever inserted: a run
 * points at the exact commands it sent. Membership of the owning organization is
 * checked by the use cases, not scoped here. A declaration whose organization was deleted
 * is kept for the rigs and runs that name it, and is read by its revisions alone, through
 * findRigRevision and findRevisions.
 */
@Injectable()
export class IotBenchInstrumentDeclarationRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async create(
    content: BenchInstrumentDeclarationContent,
    userId: string,
    targetOrganizationId: string | null,
  ): Promise<Result<BenchInstrumentDeclarationDto>> {
    return tryCatch(async () => {
      const organizationId =
        targetOrganizationId ?? (await ensurePersonalOrganization(this.database, { id: userId }));

      // One transaction so a declaration never exists without its first revision.
      return this.database.transaction(async (tx) => {
        const [declaration] = await tx
          .insert(benchInstrumentDeclarations)
          .values({ organizationId, createdBy: userId })
          .returning();

        const [revision] = await tx
          .insert(benchInstrumentDeclarationRevisions)
          .values({ ...content, declarationId: declaration.id, revision: 1, createdBy: userId })
          .returning();

        return this.toDto({ declaration: { ...declaration, organizationId }, revision });
      });
    });
  }

  /**
   * Stores the content as the next revision, or nothing when it equals the latest. The row
   * lock on the declaration makes a concurrent update wait for this one to commit, so the
   * two can never read the same latest revision and take the same number.
   */
  async addRevision(
    declarationId: string,
    content: BenchInstrumentDeclarationContent,
    userId: string,
  ): Promise<Result<BenchInstrumentDeclarationDto>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        const locked = await tx
          .select(OWNED_DECLARATION)
          .from(benchInstrumentDeclarations)
          .innerJoin(
            organizations,
            eq(organizations.id, benchInstrumentDeclarations.organizationId),
          )
          .where(eq(benchInstrumentDeclarations.id, declarationId))
          .for("update", { of: benchInstrumentDeclarations });
        // Its organization can be deleted between the caller's read and the lock.
        if (locked.length === 0) {
          throw AppError.notFound(DECLARATION_NOT_FOUND_MESSAGE);
        }

        const [declaration] = locked;
        const latest = await this.latestRevision(tx, declarationId);
        const isUnchanged = isDeepStrictEqual(
          zBenchInstrumentDeclarationContent.parse(latest),
          content,
        );
        if (isUnchanged) {
          return { ...declaration, latestRevision: latest };
        }

        const [revision] = await tx
          .insert(benchInstrumentDeclarationRevisions)
          .values({
            ...content,
            declarationId,
            revision: latest.revision + 1,
            createdBy: userId,
          })
          .returning();

        const [touched] = await tx
          .update(benchInstrumentDeclarations)
          .set({ updatedAt: sql`(now() AT TIME ZONE 'UTC')` })
          .where(eq(benchInstrumentDeclarations.id, declarationId))
          .returning();

        return this.toDto({
          declaration: { ...touched, organizationId: declaration.organizationId },
          revision,
        });
      }),
    );
  }

  async findById(declarationId: string): Promise<Result<BenchInstrumentDeclarationDto | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select(DECLARATION_WITH_REVISION)
        .from(benchInstrumentDeclarations)
        .innerJoin(organizations, eq(organizations.id, benchInstrumentDeclarations.organizationId))
        .innerJoin(
          benchInstrumentDeclarationRevisions,
          eq(benchInstrumentDeclarationRevisions.declarationId, benchInstrumentDeclarations.id),
        )
        .where(eq(benchInstrumentDeclarations.id, declarationId))
        .orderBy(desc(benchInstrumentDeclarationRevisions.revision))
        .limit(1);

      return rows.length > 0 ? this.toDto(rows[0]) : null;
    });
  }

  /** Newest declaration first, each with its latest revision. */
  async listByOrganization(
    organizationId: string,
  ): Promise<Result<BenchInstrumentDeclarationDto[]>> {
    return tryCatch(async () => {
      // DISTINCT ON keeps each declaration's first row in this order, its latest revision.
      const rows = await this.database
        .selectDistinctOn([benchInstrumentDeclarations.id], DECLARATION_WITH_REVISION)
        .from(benchInstrumentDeclarations)
        .innerJoin(organizations, eq(organizations.id, benchInstrumentDeclarations.organizationId))
        .innerJoin(
          benchInstrumentDeclarationRevisions,
          eq(benchInstrumentDeclarationRevisions.declarationId, benchInstrumentDeclarations.id),
        )
        .where(eq(benchInstrumentDeclarations.organizationId, organizationId))
        .orderBy(
          benchInstrumentDeclarations.id,
          desc(benchInstrumentDeclarationRevisions.revision),
        );

      return rows
        .map((row) => this.toDto(row))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    });
  }

  /** Every organization the user belongs to, newest declaration first, each with its latest revision. */
  async listByMember(userId: string): Promise<Result<BenchInstrumentDeclarationDto[]>> {
    return tryCatch(async () => {
      const rows = await this.database
        .selectDistinctOn([benchInstrumentDeclarations.id], DECLARATION_WITH_REVISION)
        .from(benchInstrumentDeclarations)
        .innerJoin(organizations, eq(organizations.id, benchInstrumentDeclarations.organizationId))
        .innerJoin(
          organizationMembers,
          and(
            eq(organizationMembers.organizationId, benchInstrumentDeclarations.organizationId),
            eq(organizationMembers.userId, userId),
          ),
        )
        .innerJoin(
          benchInstrumentDeclarationRevisions,
          eq(benchInstrumentDeclarationRevisions.declarationId, benchInstrumentDeclarations.id),
        )
        .orderBy(
          benchInstrumentDeclarations.id,
          desc(benchInstrumentDeclarationRevisions.revision),
        );

      return rows
        .map((row) => this.toDto(row))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    });
  }

  /** Newest first. */
  async listRevisions(
    declarationId: string,
  ): Promise<Result<BenchInstrumentDeclarationRevisionSummaryDto[]>> {
    return tryCatch(() =>
      this.database
        .select({
          revision: benchInstrumentDeclarationRevisions.revision,
          createdBy: benchInstrumentDeclarationRevisions.createdBy,
          createdAt: benchInstrumentDeclarationRevisions.createdAt,
        })
        .from(benchInstrumentDeclarationRevisions)
        .where(eq(benchInstrumentDeclarationRevisions.declarationId, declarationId))
        .orderBy(desc(benchInstrumentDeclarationRevisions.revision)),
    );
  }

  async findRevision(
    declarationId: string,
    revision: number,
  ): Promise<Result<BenchInstrumentDeclarationRevisionDto | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select()
        .from(benchInstrumentDeclarationRevisions)
        .where(
          and(
            eq(benchInstrumentDeclarationRevisions.declarationId, declarationId),
            eq(benchInstrumentDeclarationRevisions.revision, revision),
          ),
        );

      return rows.length > 0 ? this.parseRevision(rows[0]) : null;
    });
  }

  /** The revisions that are still there, in no order. */
  async findRevisions(
    refs: readonly RigDeclarationRef[],
  ): Promise<Result<BenchInstrumentDeclarationRevisionDto[]>> {
    return tryCatch(async () => {
      if (refs.length === 0) {
        return [];
      }

      const rows = await this.database
        .select()
        .from(benchInstrumentDeclarationRevisions)
        .where(
          inArray(benchInstrumentDeclarationRevisions.declarationId, [
            ...new Set(refs.map(({ id }) => id)),
          ]),
        );

      return rows
        .filter((row) =>
          refs.some(({ id, revision }) => id === row.declarationId && revision === row.revision),
        )
        .map((row) => this.parseRevision(row));
    });
  }

  async findRigRevision(
    declarationId: string,
    revision: number,
  ): Promise<Result<CalibrationRigDeclarationDto | null>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({
          revision: benchInstrumentDeclarationRevisions,
          organizationId: benchInstrumentDeclarations.organizationId,
          organizationName: owningOrganizationNameSql("bench_instrument_declarations"),
        })
        .from(benchInstrumentDeclarationRevisions)
        .innerJoin(
          benchInstrumentDeclarations,
          eq(benchInstrumentDeclarations.id, benchInstrumentDeclarationRevisions.declarationId),
        )
        .where(
          and(
            eq(benchInstrumentDeclarationRevisions.declarationId, declarationId),
            eq(benchInstrumentDeclarationRevisions.revision, revision),
          ),
        );

      if (rows.length === 0) {
        return null;
      }

      const [{ organizationId, organizationName }] = rows;
      return { ...this.parseRevision(rows[0].revision), organizationId, organizationName };
    });
  }

  /**
   * The roles whose revision the user may not choose: not stored for a declaration of the
   * organization, or the user is not a member of it. An editor's grant on a calibration can go
   * to someone outside its organization. No organization means the user's personal workspace,
   * as it does for a new calibration.
   */
  async rolesOutsideOrganization(
    refs: readonly { role: string; declaration: RigDeclarationRef }[],
    targetOrganizationId: string | null,
    userId: string,
  ): Promise<Result<string[]>> {
    return tryCatch(async () => {
      if (refs.length === 0) {
        return [];
      }

      const organizationId =
        targetOrganizationId ?? (await ensurePersonalOrganization(this.database, { id: userId }));

      return this.rolesNotHeld(refs, userId, organizationId);
    });
  }

  /** The roles whose revision is stored for no organization the user belongs to. */
  async rolesOutsideMemberships(
    refs: readonly { role: string; declaration: RigDeclarationRef }[],
    userId: string,
  ): Promise<Result<string[]>> {
    return tryCatch(async () => (refs.length === 0 ? [] : this.rolesNotHeld(refs, userId)));
  }

  /** Any of the user's organizations holds a revision, or only the one given. */
  private async rolesNotHeld(
    refs: readonly { role: string; declaration: RigDeclarationRef }[],
    userId: string,
    organizationId?: string,
  ): Promise<string[]> {
    const held = await this.database
      .select({
        declarationId: benchInstrumentDeclarationRevisions.declarationId,
        revision: benchInstrumentDeclarationRevisions.revision,
      })
      .from(benchInstrumentDeclarationRevisions)
      .innerJoin(
        benchInstrumentDeclarations,
        eq(benchInstrumentDeclarations.id, benchInstrumentDeclarationRevisions.declarationId),
      )
      .innerJoin(
        organizationMembers,
        and(
          eq(organizationMembers.organizationId, benchInstrumentDeclarations.organizationId),
          eq(organizationMembers.userId, userId),
        ),
      )
      .where(
        and(
          organizationId === undefined
            ? undefined
            : eq(benchInstrumentDeclarations.organizationId, organizationId),
          inArray(
            benchInstrumentDeclarationRevisions.declarationId,
            refs.map(({ declaration }) => declaration.id),
          ),
        ),
      );

    return refs
      .filter(
        ({ declaration }) =>
          !held.some(
            (row) => row.declarationId === declaration.id && row.revision === declaration.revision,
          ),
      )
      .map(({ role }) => role);
  }

  private async latestRevision(
    executor: DbOrTx,
    declarationId: string,
  ): Promise<BenchInstrumentDeclarationRevisionDto> {
    const [row] = await executor
      .select()
      .from(benchInstrumentDeclarationRevisions)
      .where(eq(benchInstrumentDeclarationRevisions.declarationId, declarationId))
      .orderBy(desc(benchInstrumentDeclarationRevisions.revision))
      .limit(1);

    return this.parseRevision(row);
  }

  private toDto(row: {
    declaration: DeclarationRow;
    revision: RevisionRow;
  }): BenchInstrumentDeclarationDto {
    return { ...row.declaration, latestRevision: this.parseRevision(row.revision) };
  }

  /** jsonb columns come back untyped; the contract schema is the narrowing gate. */
  private parseRevision(row: RevisionRow): BenchInstrumentDeclarationRevisionDto {
    return { ...row, ...zBenchInstrumentDeclarationContent.parse(row) };
  }
}
