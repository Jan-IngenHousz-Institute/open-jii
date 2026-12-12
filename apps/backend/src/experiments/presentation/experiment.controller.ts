import { Controller, Inject, Logger } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { FEATURE_FLAGS } from "@repo/analytics";
import { experimentContract } from "@repo/api/domains/experiment/experiment.contract";
import type { ExperimentFilterQuery } from "@repo/api/domains/experiment/experiment.schema";
import { DEFAULT_HOME_EXPERIMENTS_LIMIT } from "@repo/api/domains/experiment/experiment.schema";
import { resolveListScope } from "@repo/api/shared/listing";

import { CanAccess } from "../../authorization/can-access.decorator";
import { CanCreateInOrg } from "../../authorization/can-create-in-org.guard";
import { formatDates } from "../../common/utils/date-formatter";
import { AppError } from "../../common/utils/fp-utils";
import { listResponse } from "../../common/utils/list-response";
import { throwOrpcError, throwOrpcFailure } from "../../common/utils/orpc-fp";
import { SetVisibilityUseCase } from "../../visibility/application/use-cases/set-visibility/set-visibility";
import { CreateExperimentUseCase } from "../application/use-cases/create-experiment/create-experiment";
import { DeleteExperimentUseCase } from "../application/use-cases/delete-experiment/delete-experiment";
import { GetExperimentAccessUseCase } from "../application/use-cases/get-experiment-access/get-experiment-access";
import { GetExperimentUseCase } from "../application/use-cases/get-experiment/get-experiment";
import { ListExperimentsUseCase } from "../application/use-cases/list-experiments/list-experiments";
import { ListHomeExperimentsUseCase } from "../application/use-cases/list-home-experiments/list-home-experiments";
import { UpdateExperimentUseCase } from "../application/use-cases/update-experiment/update-experiment";
import { ANALYTICS_PORT } from "../core/ports/analytics.port";
import type { AnalyticsPort } from "../core/ports/analytics.port";

@Controller()
export class ExperimentController {
  private readonly logger = new Logger(ExperimentController.name);

  constructor(
    @Inject(ANALYTICS_PORT)
    private readonly analyticsPort: AnalyticsPort,
    private readonly createExperimentUseCase: CreateExperimentUseCase,
    private readonly getExperimentUseCase: GetExperimentUseCase,
    private readonly getExperimentAccessUseCase: GetExperimentAccessUseCase,
    private readonly listExperimentsUseCase: ListExperimentsUseCase,
    private readonly listHomeExperimentsUseCase: ListHomeExperimentsUseCase,
    private readonly updateExperimentUseCase: UpdateExperimentUseCase,
    private readonly deleteExperimentUseCase: DeleteExperimentUseCase,
    private readonly setVisibilityUseCase: SetVisibilityUseCase,
  ) {}

  @CanCreateInOrg()
  @Implement(experimentContract.createExperiment)
  createExperiment(@Session() session: UserSession) {
    return implement(experimentContract.createExperiment).handler(async ({ input }) => {
      const { organizationId, ...rest } = input;
      const transformedBody = {
        ...rest,
        embargoUntil: rest.embargoUntil ? new Date(rest.embargoUntil) : undefined,
      };

      const result = await this.createExperimentUseCase.execute(
        transformedBody,
        session.user.id,
        organizationId ?? null,
      );

      if (result.isSuccess()) {
        return formatDates(result.value);
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(experimentContract.listExperiments)
  listExperiments(@Session() session: UserSession) {
    return implement(experimentContract.listExperiments).handler(({ input }) =>
      listExperiments(this.listExperimentsUseCase, session.user.id, input, this.logger),
    );
  }

  // Declared ahead of `getExperiment`: routes register in this order, and
  // `/experiments/{id}` would otherwise take `home` as an id.
  @Implement(experimentContract.listHomeExperiments)
  listHomeExperiments(@Session() session: UserSession) {
    return implement(experimentContract.listHomeExperiments).handler(async ({ input }) => {
      const result = await this.listHomeExperimentsUseCase.execute(
        session.user.id,
        input.limit ?? DEFAULT_HOME_EXPERIMENTS_LIMIT,
      );
      if (result.isFailure()) return throwOrpcFailure(result, this.logger);
      return formatDates(result.value);
    });
  }

  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(experimentContract.getExperiment)
  getExperiment(@Session() session: UserSession) {
    return implement(experimentContract.getExperiment).handler(async ({ input }) => {
      const result = await this.getExperimentUseCase.execute(input.id, session.user.id);
      if (result.isSuccess()) {
        return formatDates(result.value);
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(experimentContract.getExperimentAccess)
  getExperimentAccess(@Session() session: UserSession) {
    return implement(experimentContract.getExperimentAccess).handler(async ({ input }) => {
      const result = await this.getExperimentAccessUseCase.execute(input.id, session.user.id);
      if (result.isSuccess()) {
        return {
          ...result.value,
          experiment: formatDates(result.value.experiment),
        };
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "experiment", action: "update" })
  @Implement(experimentContract.updateExperiment)
  updateExperiment() {
    return implement(experimentContract.updateExperiment).handler(async ({ input }) => {
      const { id, ...body } = input;
      const transformedBody = {
        ...body,
        embargoUntil: body.embargoUntil ? new Date(body.embargoUntil) : undefined,
      };
      const result = await this.updateExperimentUseCase.execute(id, transformedBody);
      if (result.isSuccess()) {
        return formatDates(result.value);
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "experiment", action: "manage" })
  @Implement(experimentContract.setVisibility)
  setVisibility() {
    return implement(experimentContract.setVisibility).handler(async ({ input }) => {
      const result = await this.setVisibilityUseCase.execute(
        "experiment",
        input.id,
        input.visibility,
      );
      if (result.isSuccess()) {
        return result.value;
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @CanAccess({ resource: "experiment", action: "manage" })
  @Implement(experimentContract.deleteExperiment)
  deleteExperiment(@Session() session: UserSession) {
    return implement(experimentContract.deleteExperiment).handler(async ({ input }) => {
      const isDeletionEnabled = await this.analyticsPort.isFeatureFlagEnabled(
        FEATURE_FLAGS.EXPERIMENT_DELETION,
        session.user,
      );

      if (!isDeletionEnabled) {
        return throwOrpcError(
          AppError.forbidden("Experiment deletion is currently disabled"),
          this.logger,
          "deleteExperiment",
        );
      }

      const result = await this.deleteExperimentUseCase.execute(input.id, session.user.id);
      if (result.isSuccess()) {
        return undefined;
      }
      return throwOrpcFailure(result, this.logger);
    });
  }
}

export function listExperiments(
  list: ListExperimentsUseCase,
  userId: string,
  input: ExperimentFilterQuery,
  logger: Logger,
) {
  const args = [
    resolveListScope(input),
    input.status,
    input.search,
    input.sort,
    input.visibility,
  ] as const;
  return listResponse(
    input,
    logger,
    () => list.execute(userId, ...args),
    (page, size) => list.executePaginated(userId, page, size, ...args),
  );
}
