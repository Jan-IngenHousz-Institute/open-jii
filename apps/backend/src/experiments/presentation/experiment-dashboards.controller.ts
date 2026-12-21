import { Controller, Logger } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { experimentDashboardsContract } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.contract";

import { CanAccess } from "../../authorization/can-access.decorator";
import { formatDates, formatDatesList } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { CreateExperimentDashboardUseCase } from "../application/use-cases/experiment-dashboards/create-experiment-dashboard";
import { DeleteExperimentDashboardUseCase } from "../application/use-cases/experiment-dashboards/delete-experiment-dashboard";
import { GetExperimentDashboardUseCase } from "../application/use-cases/experiment-dashboards/get-experiment-dashboard";
import { ListExperimentDashboardsUseCase } from "../application/use-cases/experiment-dashboards/list-experiment-dashboards";
import { UpdateExperimentDashboardUseCase } from "../application/use-cases/experiment-dashboards/update-experiment-dashboard";
import { listPreviews } from "./list-previews";

@Controller()
export class ExperimentDashboardsController {
  private readonly logger = new Logger(ExperimentDashboardsController.name);

  constructor(
    private readonly listExperimentDashboardsUseCase: ListExperimentDashboardsUseCase,
    private readonly createExperimentDashboardUseCase: CreateExperimentDashboardUseCase,
    private readonly getExperimentDashboardUseCase: GetExperimentDashboardUseCase,
    private readonly updateExperimentDashboardUseCase: UpdateExperimentDashboardUseCase,
    private readonly deleteExperimentDashboardUseCase: DeleteExperimentDashboardUseCase,
  ) {}

  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(experimentDashboardsContract.listExperimentDashboardSummaries)
  listDashboardSummaries(@Session() session: UserSession) {
    return implement(experimentDashboardsContract.listExperimentDashboardSummaries).handler(
      async ({ input }) => {
        const result = await this.listExperimentDashboardsUseCase.execute(
          input.id,
          session.user.id,
          input.limit,
          input.offset,
          input.afterId,
        );
        if (result.isFailure()) return throwOrpcFailure(result, this.logger);
        const previews = listPreviews(result.value);
        return result.value.map((board) => ({
          id: board.id,
          name: board.name,
          widgetCount: board.widgets.length,
          createdByName: board.createdByName,
          updatedAt: board.updatedAt.toISOString(),
          preview: previews.has(board) ? formatDates(board) : undefined,
        }));
      },
    );
  }

  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(experimentDashboardsContract.listExperimentDashboards)
  listDashboards(@Session() session: UserSession) {
    return implement(experimentDashboardsContract.listExperimentDashboards).handler(
      async ({ input }) => {
        const result = await this.listExperimentDashboardsUseCase.execute(
          input.id,
          session.user.id,
          input.limit,
          input.offset,
        );
        if (result.isSuccess()) {
          return formatDatesList(result.value);
        }
        return throwOrpcFailure(result, this.logger);
      },
    );
  }

  @CanAccess({ resource: "experiment", action: "manage" })
  @Implement(experimentDashboardsContract.createExperimentDashboard)
  createDashboard(@Session() session: UserSession) {
    return implement(experimentDashboardsContract.createExperimentDashboard).handler(
      async ({ input }) => {
        const { id, ...body } = input;
        const result = await this.createExperimentDashboardUseCase.execute(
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
  @Implement(experimentDashboardsContract.getExperimentDashboard)
  getDashboard(@Session() session: UserSession) {
    return implement(experimentDashboardsContract.getExperimentDashboard).handler(
      async ({ input }) => {
        const result = await this.getExperimentDashboardUseCase.execute(
          input.id,
          input.dashboardId,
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
  @Implement(experimentDashboardsContract.updateExperimentDashboard)
  updateDashboard(@Session() session: UserSession) {
    return implement(experimentDashboardsContract.updateExperimentDashboard).handler(
      async ({ input }) => {
        const { id, dashboardId, ...body } = input;
        const result = await this.updateExperimentDashboardUseCase.execute(
          id,
          dashboardId,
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
  @Implement(experimentDashboardsContract.deleteExperimentDashboard)
  deleteDashboard(@Session() session: UserSession) {
    return implement(experimentDashboardsContract.deleteExperimentDashboard).handler(
      async ({ input }) => {
        const result = await this.deleteExperimentDashboardUseCase.execute(
          input.id,
          input.dashboardId,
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
