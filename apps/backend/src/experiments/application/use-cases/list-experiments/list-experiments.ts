import { Injectable, Logger } from "@nestjs/common";

import { ExperimentStatus } from "@repo/api/domains/experiment/experiment.schema";
import type {
  ExperimentSort,
  ExperimentVisibility,
} from "@repo/api/domains/experiment/experiment.schema";
import type { ResourceScope } from "@repo/api/shared/listing";

import type { AppError, Result } from "../../../../common/utils/fp-utils";
import { activityOrder, activityPage } from "../../../../metrics/application/activity-listing";
import type { ActivityPage } from "../../../../metrics/application/activity-listing";
import { ResourceMetricsService } from "../../../../metrics/application/resource-metrics.service";
import { ExperimentRepository } from "../../../core/repositories/experiment.repository";
import type { ExperimentSearchRow } from "../../../core/repositories/experiment.repository";

@Injectable()
export class ListExperimentsUseCase {
  private readonly logger = new Logger(ListExperimentsUseCase.name);

  constructor(
    private readonly experimentRepository: ExperimentRepository,
    private readonly resourceMetrics: ResourceMetricsService,
  ) {}

  /**
   * Return accessible experiments using the filters and ordering of
   * {@link ExperimentRepository.findAll}, including any repository failure result.
   */
  async execute(
    userId: string,
    scope?: ResourceScope,
    statuses?: ExperimentStatus[],
    search?: string,
    sort?: ExperimentSort,
    visibilities?: ExperimentVisibility[],
  ): Promise<Result<ExperimentSearchRow[]>> {
    this.logger.log({
      msg: "Listing experiments",
      operation: "list",
      userId,
      scope,
      statuses,
      visibilities,
      hasSearch: !!search,
    });

    const order = await activityOrder(this.resourceMetrics, "experiment", sort);
    const result = await this.experimentRepository.findAll(
      userId,
      scope,
      statuses,
      search,
      undefined,
      { visibilities },
      order.sort,
      order.totals,
    );

    result.fold(
      (experiments: ExperimentSearchRow[]) => {
        this.logger.debug({
          msg: "Found experiments",
          operation: "list",
          userId,
          count: experiments.length,
        });
      },
      (error: AppError) => {
        this.logger.error({
          msg: "Failed to list experiments",
          errorCode: error.code,
          operation: "list",
          userId,
        });
      },
    );

    return result;
  }

  /**
   * Return a 1-based page and the matching total using {@link ExperimentRepository.findPage}.
   * Each item includes activity, or null when no series is available. Repository failures
   * are returned unchanged; errors thrown by the metrics service reject this promise.
   */
  async executePaginated(
    userId: string,
    page: number,
    pageSize: number,
    scope?: ResourceScope,
    statuses?: ExperimentStatus[],
    search?: string,
    sort?: ExperimentSort,
    visibilities?: ExperimentVisibility[],
  ): Promise<Result<ActivityPage<ExperimentSearchRow>>> {
    this.logger.log({
      msg: "Listing experiments",
      operation: "listPaginated",
      userId,
      page,
      pageSize,
      scope,
      statuses,
      visibilities,
      hasSearch: !!search,
      sort,
    });

    return activityPage(this.resourceMetrics, "experiment", sort, (activeSort, totals) =>
      this.experimentRepository.findPage(
        userId,
        page,
        pageSize,
        scope,
        statuses,
        search,
        { visibilities },
        activeSort,
        totals,
      ),
    );
  }
}
