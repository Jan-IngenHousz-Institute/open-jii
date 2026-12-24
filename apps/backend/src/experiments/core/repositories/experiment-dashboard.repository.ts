import { Injectable, Inject } from "@nestjs/common";

import { and, eq, experimentDashboards, desc, profiles, getTableColumns } from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import { atRevision } from "../../../common/utils/row-revision";
import type {
  ExperimentDashboardDto,
  CreateExperimentDashboardDto,
  UpdateExperimentDashboardDto,
} from "../models/experiment-dashboards.model";

const { searchVector: _searchVector, ...dashboardColumns } = getTableColumns(experimentDashboards);

@Injectable()
export class ExperimentDashboardRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async listDashboards(
    experimentId: string,
    limit: number,
    offset: number,
  ): Promise<Result<ExperimentDashboardDto[]>> {
    return tryCatch(async () => {
      const results = await this.database
        .select({
          experiment_dashboards: dashboardColumns,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
        })
        .from(experimentDashboards)
        .leftJoin(profiles, eq(experimentDashboards.createdBy, profiles.userId))
        .where(eq(experimentDashboards.experimentId, experimentId))
        .orderBy(desc(experimentDashboards.createdAt))
        .limit(limit)
        .offset(offset);

      return results.map((r) => this.toDashboardDto(r));
    });
  }

  async create(
    experimentId: string,
    dto: CreateExperimentDashboardDto,
    createdBy: string,
  ): Promise<Result<ExperimentDashboardDto[]>> {
    return tryCatch(async () => {
      const insertResults = await this.database
        .insert(experimentDashboards)
        .values({
          experimentId,
          name: dto.name,
          description: dto.description ?? null,
          // The DB defaults handle layout/widgets if omitted (the Drizzle
          // SQL defaults `{"columns":12,...}` and `[]`). Spread only when
          // the caller actually supplied a value to keep the seed tidy.
          ...(dto.layout !== undefined ? { layout: dto.layout } : {}),
          ...(dto.widgets !== undefined ? { widgets: dto.widgets } : {}),
          createdBy,
        })
        .returning({ id: experimentDashboards.id });

      const results = await this.database
        .select({
          experiment_dashboards: dashboardColumns,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
        })
        .from(experimentDashboards)
        .leftJoin(profiles, eq(experimentDashboards.createdBy, profiles.userId))
        .where(eq(experimentDashboards.id, insertResults[0].id));

      return results.map((r) => this.toDashboardDto(r));
    });
  }

  async findById(id: string): Promise<Result<ExperimentDashboardDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select({
          experiment_dashboards: dashboardColumns,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
        })
        .from(experimentDashboards)
        .leftJoin(profiles, eq(experimentDashboards.createdBy, profiles.userId))
        .where(eq(experimentDashboards.id, id))
        .limit(1);

      if (result.length === 0) {
        return null;
      }
      return this.toDashboardDto(result[0]);
    });
  }

  async update(
    id: string,
    { expectedRevision, ...changes }: UpdateExperimentDashboardDto,
  ): Promise<Result<ExperimentDashboardDto[]>> {
    return tryCatch(async () => {
      const updated = await this.database
        .update(experimentDashboards)
        .set(changes)
        .where(
          and(
            eq(experimentDashboards.id, id),
            atRevision(experimentDashboards.revision, expectedRevision),
          ),
        )
        .returning(dashboardColumns);
      if (updated.length === 0) return [];

      // Answer with the row this update wrote: a second read could return a later edit's revision.
      const authors = await this.database
        .select({ firstName: getAnonymizedFirstName(), lastName: getAnonymizedLastName() })
        .from(profiles)
        .where(eq(profiles.userId, updated[0].createdBy));

      return updated.map((row) =>
        this.toDashboardDto({
          experiment_dashboards: row,
          firstName: null,
          lastName: null,
          ...authors.at(0),
        }),
      );
    });
  }

  async delete(id: string): Promise<Result<void>> {
    return tryCatch(async () => {
      await this.database.delete(experimentDashboards).where(eq(experimentDashboards.id, id));
    });
  }

  // Drizzle's jsonb columns surface as `unknown`, so the cast bridges to the
  // zod-validated DTO shape here at the read boundary. Done once per row.
  private toDashboardDto(row: {
    experiment_dashboards: Omit<typeof experimentDashboards.$inferSelect, "searchVector">;
    firstName: string | null;
    lastName: string | null;
  }): ExperimentDashboardDto {
    return {
      ...(row.experiment_dashboards as Omit<ExperimentDashboardDto, "createdByName">),
      createdByName: row.firstName && row.lastName ? `${row.firstName} ${row.lastName}` : undefined,
    };
  }
}
