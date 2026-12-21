import { Controller, Logger } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { experimentVisualizationsContract } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.contract";

import { CanAccess } from "../../authorization/can-access.decorator";
import { formatDates } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { CreateExperimentVisualizationUseCase } from "../application/use-cases/experiment-visualizations/create-experiment-visualization";
import { DeleteExperimentVisualizationUseCase } from "../application/use-cases/experiment-visualizations/delete-experiment-visualization";
import { GetExperimentVisualizationUseCase } from "../application/use-cases/experiment-visualizations/get-experiment-visualization";
import { ListExperimentVisualizationsUseCase } from "../application/use-cases/experiment-visualizations/list-experiment-visualizations";
import { UpdateExperimentVisualizationUseCase } from "../application/use-cases/experiment-visualizations/update-experiment-visualization";
import type { ExperimentVisualizationDto } from "../core/models/experiment-visualizations.model";
import { listPreviews } from "./list-previews";

// Saved chart settings are JSON. Only the two database columns need date formatting.
function chartResponse(chart: ExperimentVisualizationDto) {
  return {
    ...chart,
    createdAt: chart.createdAt.toISOString(),
    updatedAt: chart.updatedAt.toISOString(),
  };
}

@Controller()
export class ExperimentVisualizationsController {
  private readonly logger = new Logger(ExperimentVisualizationsController.name);

  constructor(
    private readonly listExperimentVisualizationsUseCase: ListExperimentVisualizationsUseCase,
    private readonly createExperimentVisualizationUseCase: CreateExperimentVisualizationUseCase,
    private readonly getExperimentVisualizationUseCase: GetExperimentVisualizationUseCase,
    private readonly updateExperimentVisualizationUseCase: UpdateExperimentVisualizationUseCase,
    private readonly deleteExperimentVisualizationUseCase: DeleteExperimentVisualizationUseCase,
  ) {}

  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(experimentVisualizationsContract.listExperimentVisualizationSummaries)
  listVisualizationSummaries(@Session() session: UserSession) {
    return implement(experimentVisualizationsContract.listExperimentVisualizationSummaries).handler(
      async ({ input }) => {
        const { id, ...query } = input;
        const result = await this.listExperimentVisualizationsUseCase.execute(id, session.user.id, {
          ...query,
          offset: 0,
        });
        if (result.isFailure()) return throwOrpcFailure(result, this.logger);

        const previews = listPreviews(result.value);
        return result.value.map((chart) => ({
          id: chart.id,
          name: chart.name,
          description: chart.description,
          chartType: chart.chartType,
          createdByName: chart.createdByName,
          updatedAt: chart.updatedAt.toISOString(),
          preview: previews.has(chart) ? chartResponse(chart) : undefined,
        }));
      },
    );
  }

  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(experimentVisualizationsContract.listExperimentVisualizations)
  listVisualizations(@Session() session: UserSession) {
    return implement(experimentVisualizationsContract.listExperimentVisualizations).handler(
      async ({ input }) => {
        const { id, ...query } = input;
        const result = await this.listExperimentVisualizationsUseCase.execute(
          id,
          session.user.id,
          query,
        );
        if (result.isSuccess()) {
          return result.value.map(chartResponse);
        }
        return throwOrpcFailure(result, this.logger);
      },
    );
  }

  @CanAccess({ resource: "experiment", action: "manage" })
  @Implement(experimentVisualizationsContract.createExperimentVisualization)
  createVisualization(@Session() session: UserSession) {
    return implement(experimentVisualizationsContract.createExperimentVisualization).handler(
      async ({ input }) => {
        const { id, ...body } = input;
        const result = await this.createExperimentVisualizationUseCase.execute(
          id,
          body,
          session.user.id,
        );
        if (result.isSuccess()) {
          return formatDates(result.value);
        }
        return throwOrpcFailure(result, this.logger);
      },
    );
  }

  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(experimentVisualizationsContract.getExperimentVisualization)
  getVisualization(@Session() session: UserSession) {
    return implement(experimentVisualizationsContract.getExperimentVisualization).handler(
      async ({ input }) => {
        const result = await this.getExperimentVisualizationUseCase.execute(
          input.id,
          input.visualizationId,
          session.user.id,
        );
        if (result.isSuccess()) {
          return formatDates(result.value);
        }
        return throwOrpcFailure(result, this.logger);
      },
    );
  }

  @CanAccess({ resource: "experiment", action: "manage" })
  @Implement(experimentVisualizationsContract.updateExperimentVisualization)
  updateVisualization(@Session() session: UserSession) {
    return implement(experimentVisualizationsContract.updateExperimentVisualization).handler(
      async ({ input }) => {
        const { id, visualizationId, ...body } = input;
        const result = await this.updateExperimentVisualizationUseCase.execute(
          id,
          visualizationId,
          body,
          session.user.id,
        );
        if (result.isSuccess()) {
          return formatDates(result.value);
        }
        return throwOrpcFailure(result, this.logger);
      },
    );
  }

  @CanAccess({ resource: "experiment", action: "manage" })
  @Implement(experimentVisualizationsContract.deleteExperimentVisualization)
  deleteVisualization(@Session() session: UserSession) {
    return implement(experimentVisualizationsContract.deleteExperimentVisualization).handler(
      async ({ input }) => {
        const result = await this.deleteExperimentVisualizationUseCase.execute(
          input.id,
          input.visualizationId,
          session.user.id,
        );
        if (result.isSuccess()) {
          return undefined;
        }
        return throwOrpcFailure(result, this.logger);
      },
    );
  }
}
