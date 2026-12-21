import { Injectable, Logger } from "@nestjs/common";

import { Result, failure, AppError } from "../../../../common/utils/fp-utils";
import type { ExperimentDto } from "../../../core/models/experiment.model";
import { ExperimentRepository } from "../../../core/repositories/experiment.repository";
import { FlowRepository } from "../../../core/repositories/flow.repository";

@Injectable()
export class DetachWorkbookUseCase {
  private readonly logger = new Logger(DetachWorkbookUseCase.name);

  constructor(
    private readonly experimentRepository: ExperimentRepository,
    private readonly flowRepository: FlowRepository,
  ) {}

  async execute(experimentId: string, userId: string): Promise<Result<ExperimentDto>> {
    const experimentResult = await this.experimentRepository.findOne(experimentId);

    return experimentResult.chain(async (experiment: ExperimentDto | null) => {
      if (!experiment) {
        return failure(AppError.notFound(`Experiment with ID ${experimentId} not found`));
      }

      if (!experiment.workbookId) {
        return failure(AppError.badRequest("Experiment does not have an attached workbook"));
      }

      // Clear workbookId but keep workbookVersionId for historical reference
      const updateResult = await this.experimentRepository.changeWorkbook(
        experimentId,
        experiment,
        { workbookId: null },
        (tx) => this.flowRepository.deleteByExperimentId(experimentId, tx),
      );
      if (updateResult.isFailure()) return updateResult;

      this.logger.log({
        msg: "Workbook detached from experiment",
        operation: "detachWorkbook",
        experimentId,
        userId,
        previousWorkbookId: experiment.workbookId,
      });

      return updateResult;
    });
  }
}
