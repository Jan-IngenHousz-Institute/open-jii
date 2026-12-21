import { Injectable, Logger } from "@nestjs/common";

import type { ListExperimentVisualizationsQuery } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { STALE_LIST_CURSOR } from "@repo/api/shared/errors";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { Result, failure, AppError } from "../../../../common/utils/fp-utils";
import { ExperimentVisualizationDto } from "../../../core/models/experiment-visualizations.model";
import { ExperimentVisualizationRepository } from "../../../core/repositories/experiment-visualization.repository";
import { ExperimentRepository } from "../../../core/repositories/experiment.repository";

@Injectable()
export class ListExperimentVisualizationsUseCase {
  private readonly logger = new Logger(ListExperimentVisualizationsUseCase.name);

  constructor(
    private readonly experimentRepository: ExperimentRepository,
    private readonly experimentVisualizationRepository: ExperimentVisualizationRepository,
  ) {}

  async execute(
    experimentId: string,
    userId: string,
    query?: ListExperimentVisualizationsQuery,
  ): Promise<Result<ExperimentVisualizationDto[]>> {
    this.logger.log({
      msg: "Listing visualizations of experiment",
      operation: "listExperimentVisualizations",
      experimentId,
      userId,
    });

    const experimentResult = await this.experimentRepository.findOne(experimentId);
    if (experimentResult.isFailure()) {
      return failure(experimentResult.error);
    }
    if (!experimentResult.value) {
      this.logger.warn({
        msg: "Attempt to list visualizations of non-existent experiment",
        operation: "listExperimentVisualizations",
        experimentId,
        userId,
      });
      return failure(AppError.notFound(`Experiment with ID ${experimentId} not found`));
    }

    const visualizationsResult = await this.experimentVisualizationRepository.listVisualizations(
      experimentId,
      query,
      userId,
    );

    if (visualizationsResult.isFailure()) {
      if (visualizationsResult.error.code === STALE_LIST_CURSOR) return visualizationsResult;
      this.logger.error({
        msg: "Failed to retrieve visualizations for experiment",
        errorCode: ErrorCodes.EXPERIMENT_VISUALIZATIONS_LIST_FAILED,
        operation: "listExperimentVisualizations",
        experimentId,
        userId,
        error: visualizationsResult.error.message,
      });
      return failure(AppError.internal("Failed to retrieve experiment visualizations"));
    }

    this.logger.debug({
      msg: "Retrieved visualizations for experiment",
      operation: "listExperimentVisualizations",
      experimentId,
      userId,
      count: visualizationsResult.value.length,
    });
    return visualizationsResult;
  }
}
