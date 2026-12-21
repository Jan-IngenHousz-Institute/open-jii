import { Injectable, Logger } from "@nestjs/common";

import { STALE_LIST_CURSOR } from "@repo/api/shared/errors";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { Result, failure, AppError } from "../../../../common/utils/fp-utils";
import { ExperimentDashboardDto } from "../../../core/models/experiment-dashboards.model";
import { ExperimentDashboardRepository } from "../../../core/repositories/experiment-dashboard.repository";
import { ExperimentRepository } from "../../../core/repositories/experiment.repository";

@Injectable()
export class ListExperimentDashboardsUseCase {
  private readonly logger = new Logger(ListExperimentDashboardsUseCase.name);

  constructor(
    private readonly experimentRepository: ExperimentRepository,
    private readonly experimentDashboardRepository: ExperimentDashboardRepository,
  ) {}

  async execute(
    experimentId: string,
    userId: string,
    limit: number,
    offset: number,
    afterId?: string,
  ): Promise<Result<ExperimentDashboardDto[]>> {
    this.logger.log({
      msg: "Listing dashboards of experiment",
      operation: "listExperimentDashboards",
      experimentId,
      userId,
      limit,
      offset,
    });

    const experimentResult = await this.experimentRepository.findOne(experimentId);
    if (experimentResult.isFailure()) {
      return failure(experimentResult.error);
    }
    if (!experimentResult.value) {
      this.logger.warn({
        msg: "Attempt to list dashboards of non-existent experiment",
        errorCode: ErrorCodes.EXPERIMENT_NOT_FOUND,
        operation: "listExperimentDashboards",
        experimentId,
        userId,
      });
      return failure(AppError.notFound(`Experiment with ID ${experimentId} not found`));
    }

    const dashboardsResult = await this.experimentDashboardRepository.listDashboards(
      experimentId,
      limit,
      offset,
      afterId ? { afterId, userId } : undefined,
    );

    if (dashboardsResult.isFailure()) {
      if (dashboardsResult.error.code === STALE_LIST_CURSOR) return dashboardsResult;
      this.logger.error({
        msg: "Failed to retrieve dashboards for experiment",
        errorCode: ErrorCodes.EXPERIMENT_DASHBOARDS_LIST_FAILED,
        operation: "listExperimentDashboards",
        experimentId,
        userId,
        error: dashboardsResult.error.message,
      });
      return failure(AppError.internal("Failed to retrieve experiment dashboards"));
    }

    this.logger.debug({
      msg: "Retrieved dashboards for experiment",
      operation: "listExperimentDashboards",
      experimentId,
      userId,
      count: dashboardsResult.value.length,
    });
    return dashboardsResult;
  }
}
