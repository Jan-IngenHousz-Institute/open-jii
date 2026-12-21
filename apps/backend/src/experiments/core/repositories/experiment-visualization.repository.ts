import { Injectable, Inject, Logger } from "@nestjs/common";

import type { ListExperimentVisualizationsQuery } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import {
  zListExperimentVisualizationsQuery,
  UNSUPPORTED_SLOPED_REFERENCE_LINE_MESSAGE,
  unsupportedSlopedReferenceLineIndexes,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import {
  and,
  eq,
  experimentVisualizations,
  desc,
  profiles,
  sql,
  getTableColumns,
  inArray,
} from "@repo/database";
import type { DatabaseInstance, SQL } from "@repo/database";

import { AppError, Result, success, tryCatch } from "../../../common/utils/fp-utils";
import {
  getAnonymizedFirstName,
  getAnonymizedLastName,
} from "../../../common/utils/profile-anonymization";
import type {
  ExperimentVisualizationDto,
  CreateExperimentVisualizationDto,
  UpdateExperimentVisualizationDto,
} from "../models/experiment-visualizations.model";
import { selectExperimentVisualizationSchema } from "../models/experiment-visualizations.model";

const { searchVector: _searchVector, ...visualizationColumns } =
  getTableColumns(experimentVisualizations);

function visualizationInExperiment(experimentId: string, id: string) {
  return and(
    eq(experimentVisualizations.experimentId, experimentId),
    eq(experimentVisualizations.id, id),
  );
}

@Injectable()
export class ExperimentVisualizationRepository {
  private readonly logger = new Logger(ExperimentVisualizationRepository.name);

  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async listVisualizations(
    experimentId: string,
    {
      afterId,
      chartFamily,
      ids,
      limit,
      offset,
    }: ListExperimentVisualizationsQuery = zListExperimentVisualizationsQuery.parse({}),
  ): Promise<Result<ExperimentVisualizationDto[]>> {
    return tryCatch(async () => {
      const page: ExperimentVisualizationDto[] = [];
      const selectedIds = ids?.split(",");
      let cursor = afterId;
      let skip = offset;
      // Offsets count readable charts. A malformed legacy row must neither take a
      // page slot nor hide later charts. Stop fetching as soon as the page is full.
      let batchSize = skip ? Math.min(256, skip + limit) : limit;
      for (;;) {
        // Compare timestamps in Postgres. Passing them through Date loses microseconds.
        const anchor = cursor
          ? this.database
              .select({
                createdAt: experimentVisualizations.createdAt,
                id: experimentVisualizations.id,
              })
              .from(experimentVisualizations)
              .where(visualizationInExperiment(experimentId, cursor))
          : undefined;
        const rows = await this.database
          .select({
            experiment_visualizations: visualizationColumns,
            profileUserId: profiles.userId,
            firstName: getAnonymizedFirstName(),
            lastName: getAnonymizedLastName(),
          })
          .from(experimentVisualizations)
          .leftJoin(profiles, eq(experimentVisualizations.createdBy, profiles.userId))
          .where(
            and(
              eq(experimentVisualizations.experimentId, experimentId),
              selectedIds ? inArray(experimentVisualizations.id, selectedIds) : undefined,
              chartFamily ? eq(experimentVisualizations.chartFamily, chartFamily) : undefined,
              anchor
                ? sql`(${experimentVisualizations.createdAt}, ${experimentVisualizations.id}) < ${anchor}`
                : undefined,
            ),
          )
          .orderBy(desc(experimentVisualizations.createdAt), desc(experimentVisualizations.id))
          .limit(batchSize);

        for (const row of rows) {
          const visualization = this.parseVisualization({
            ...row.experiment_visualizations,
            createdByName:
              row.profileUserId && row.firstName && row.lastName
                ? `${row.firstName} ${row.lastName}`
                : undefined,
          });
          if (!visualization) continue;
          if (skip > 0) {
            skip--;
            continue;
          }
          page.push(visualization);
          if (page.length === limit) return page;
        }
        if (rows.length < batchSize) return page;
        cursor = rows[rows.length - 1].experiment_visualizations.id;
        // Bound each fetch, even for a deep offset or a run of unreadable charts.
        batchSize = Math.min(256, Math.max(32, skip + limit - page.length));
      }
    });
  }

  async create(
    experimentId: string,
    dto: CreateExperimentVisualizationDto,
    createdBy: string,
  ): Promise<Result<ExperimentVisualizationDto[]>> {
    return tryCatch(async () => {
      const insertResults = await this.database
        .insert(experimentVisualizations)
        .values({
          experimentId,
          name: dto.name,
          description: dto.description ?? null,
          chartFamily: dto.chartFamily,
          chartType: dto.chartType,
          config: dto.config ?? {},
          dataConfig: dto.dataConfig,
          createdBy,
        })
        .returning({ id: experimentVisualizations.id });

      // Fetch the created record with profile information
      const results = await this.database
        .select({
          experiment_visualizations: visualizationColumns,
          profileUserId: profiles.userId,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
        })
        .from(experimentVisualizations)
        .leftJoin(profiles, eq(experimentVisualizations.createdBy, profiles.userId))
        .where(eq(experimentVisualizations.id, insertResults[0].id));

      return results.map((result) => {
        const augmentedResult = result.experiment_visualizations as ExperimentVisualizationDto;
        augmentedResult.createdByName =
          result.profileUserId && result.firstName && result.lastName
            ? `${result.firstName} ${result.lastName}`
            : undefined;
        return augmentedResult;
      });
    });
  }

  async findById(id: string): Promise<Result<ExperimentVisualizationDto | null>> {
    return this.findOne(eq(experimentVisualizations.id, id));
  }

  private async findOne(
    condition: SQL | undefined,
  ): Promise<Result<ExperimentVisualizationDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select({
          experiment_visualizations: visualizationColumns,
          profileUserId: profiles.userId,
          firstName: getAnonymizedFirstName(),
          lastName: getAnonymizedLastName(),
        })
        .from(experimentVisualizations)
        .leftJoin(profiles, eq(experimentVisualizations.createdBy, profiles.userId))
        .where(condition)
        .limit(1);

      if (result.length === 0) {
        return null;
      }

      const augmentedResult = result[0].experiment_visualizations as ExperimentVisualizationDto;
      augmentedResult.createdByName =
        result[0].profileUserId && result[0].firstName && result[0].lastName
          ? `${result[0].firstName} ${result[0].lastName}`
          : undefined;
      return augmentedResult;
    });
  }

  async existsInExperiment(experimentId: string, id: string): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const rows = await this.database
        .select({ id: experimentVisualizations.id })
        .from(experimentVisualizations)
        .where(visualizationInExperiment(experimentId, id))
        .limit(1);

      return rows.length > 0;
    });
  }

  async findReadableInExperiment(
    experimentId: string,
    id: string,
  ): Promise<Result<ExperimentVisualizationDto | null>> {
    const result = await this.findOne(visualizationInExperiment(experimentId, id));
    if (result.isFailure()) {
      return result;
    }
    return success(result.value ? this.parseVisualization(result.value) : null);
  }

  private parseVisualization(visualization: {
    id: string;
    experimentId: string;
    [key: string]: unknown;
  }): ExperimentVisualizationDto | null {
    const parsed = selectExperimentVisualizationSchema.safeParse(visualization);
    if (parsed.success) {
      return parsed.data;
    }

    this.logger.warn({
      msg: "Skipping unreadable experiment visualization",
      operation: "readExperimentVisualization",
      visualizationId: visualization.id,
      experimentId: visualization.experimentId,
      issues: parsed.error.issues.map(({ path, code }) => ({ path, code })),
    });
    return null;
  }

  async update(
    experimentId: string,
    id: string,
    dto: UpdateExperimentVisualizationDto,
  ): Promise<Result<ExperimentVisualizationDto[]>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        const condition = visualizationInExperiment(experimentId, id);
        const rows = await tx
          .select({
            experiment_visualizations: visualizationColumns,
            profileUserId: profiles.userId,
            firstName: getAnonymizedFirstName(),
            lastName: getAnonymizedLastName(),
          })
          .from(experimentVisualizations)
          .leftJoin(profiles, eq(experimentVisualizations.createdBy, profiles.userId))
          .where(condition)
          .for("update", { of: experimentVisualizations });
        const current = rows.at(0);
        if (!current) {
          return [];
        }

        const changes = Object.fromEntries(
          Object.entries<unknown>(dto).filter(([, value]) => value !== undefined),
        );
        const candidate = selectExperimentVisualizationSchema.safeParse({
          ...current.experiment_visualizations,
          ...changes,
          updatedAt: new Date(),
          createdByName:
            current.profileUserId && current.firstName && current.lastName
              ? `${current.firstName} ${current.lastName}`
              : undefined,
        });
        if (!candidate.success) {
          const fields = new Set(candidate.error.issues.map(({ path }) => path.join(".")));
          throw AppError.validationError(`Invalid saved chart fields: ${[...fields].join(", ")}`);
        }

        if (
          (dto.chartType !== undefined || dto.config !== undefined) &&
          unsupportedSlopedReferenceLineIndexes(candidate.data.chartType, candidate.data.config)
            .length > 0
        ) {
          throw AppError.validationError(UNSUPPORTED_SLOPED_REFERENCE_LINE_MESSAGE);
        }

        const updated = await tx
          .update(experimentVisualizations)
          .set(dto)
          .where(condition)
          .returning({ updatedAt: experimentVisualizations.updatedAt });
        return updated.map(({ updatedAt }) => ({
          ...candidate.data,
          updatedAt,
        }));
      }),
    );
  }

  async delete(experimentId: string, id: string): Promise<Result<void>> {
    return tryCatch(async () => {
      await this.database
        .delete(experimentVisualizations)
        .where(visualizationInExperiment(experimentId, id));
    });
  }
}
