import { Controller, Logger } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { iotCalibrationContract } from "@repo/api/domains/iot/calibration/iot-calibration.contract";

import { CanCreateInOrg } from "../../authorization/can-create-in-org.guard";
import { formatDates, formatDatesList } from "../../common/utils/date-formatter";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { CalibrationFlagService } from "../application/services/calibration-flag.service";
import { CreateBenchInstrumentDeclarationUseCase } from "../application/use-cases/create-bench-instrument-declaration/create-bench-instrument-declaration";
import { GetBenchInstrumentDeclarationRevisionUseCase } from "../application/use-cases/get-bench-instrument-declaration-revision/get-bench-instrument-declaration-revision";
import { GetBenchInstrumentDeclarationUseCase } from "../application/use-cases/get-bench-instrument-declaration/get-bench-instrument-declaration";
import { ListBenchInstrumentDeclarationsUseCase } from "../application/use-cases/list-bench-instrument-declarations/list-bench-instrument-declarations";
import { ListMyBenchInstrumentDeclarationsUseCase } from "../application/use-cases/list-my-bench-instrument-declarations/list-my-bench-instrument-declarations";
import { UpdateBenchInstrumentDeclarationUseCase } from "../application/use-cases/update-bench-instrument-declaration/update-bench-instrument-declaration";

/** Membership of the owning organization is checked by each use case, not by a route guard. */
@Controller()
export class IotBenchInstrumentDeclarationController {
  private readonly logger = new Logger(IotBenchInstrumentDeclarationController.name);

  constructor(
    private readonly calibrationFlag: CalibrationFlagService,
    private readonly createBenchInstrumentDeclarationUseCase: CreateBenchInstrumentDeclarationUseCase,
    private readonly updateBenchInstrumentDeclarationUseCase: UpdateBenchInstrumentDeclarationUseCase,
    private readonly listBenchInstrumentDeclarationsUseCase: ListBenchInstrumentDeclarationsUseCase,
    private readonly listMyBenchInstrumentDeclarationsUseCase: ListMyBenchInstrumentDeclarationsUseCase,
    private readonly getBenchInstrumentDeclarationUseCase: GetBenchInstrumentDeclarationUseCase,
    private readonly getBenchInstrumentDeclarationRevisionUseCase: GetBenchInstrumentDeclarationRevisionUseCase,
  ) {}

  @Implement(iotCalibrationContract.listBenchInstrumentDeclarations)
  listBenchInstrumentDeclarations(@Session() session: UserSession) {
    return implement(iotCalibrationContract.listBenchInstrumentDeclarations).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(session.user, "listBenchInstrumentDeclarations");

        const result = await this.listBenchInstrumentDeclarationsUseCase.execute(
          input.organizationId,
          session.user.id,
        );

        if (result.isSuccess()) {
          return formatDatesList(result.value);
        }

        return throwOrpcFailure(result, this.logger, "listBenchInstrumentDeclarations");
      },
    );
  }

  @Implement(iotCalibrationContract.listMyBenchInstrumentDeclarations)
  listMyBenchInstrumentDeclarations(@Session() session: UserSession) {
    return implement(iotCalibrationContract.listMyBenchInstrumentDeclarations).handler(async () => {
      await this.calibrationFlag.requireEnabled(session.user, "listMyBenchInstrumentDeclarations");

      const result = await this.listMyBenchInstrumentDeclarationsUseCase.execute(session.user.id);

      if (result.isSuccess()) {
        return formatDatesList(result.value);
      }

      return throwOrpcFailure(result, this.logger, "listMyBenchInstrumentDeclarations");
    });
  }

  @Implement(iotCalibrationContract.getBenchInstrumentDeclaration)
  getBenchInstrumentDeclaration(@Session() session: UserSession) {
    return implement(iotCalibrationContract.getBenchInstrumentDeclaration).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(session.user, "getBenchInstrumentDeclaration");

        const result = await this.getBenchInstrumentDeclarationUseCase.execute(
          input.declarationId,
          session.user.id,
        );

        if (result.isSuccess()) {
          return formatDates(result.value);
        }

        return throwOrpcFailure(result, this.logger, "getBenchInstrumentDeclaration");
      },
    );
  }

  @Implement(iotCalibrationContract.getBenchInstrumentDeclarationRevision)
  getBenchInstrumentDeclarationRevision(@Session() session: UserSession) {
    return implement(iotCalibrationContract.getBenchInstrumentDeclarationRevision).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(
          session.user,
          "getBenchInstrumentDeclarationRevision",
        );

        const result = await this.getBenchInstrumentDeclarationRevisionUseCase.execute(
          input.declarationId,
          input.revision,
          session.user.id,
        );

        if (result.isSuccess()) {
          return formatDates(result.value);
        }

        return throwOrpcFailure(result, this.logger, "getBenchInstrumentDeclarationRevision");
      },
    );
  }

  // Whoever may create a calibration in the organization may declare an instrument there.
  @CanCreateInOrg()
  @Implement(iotCalibrationContract.createBenchInstrumentDeclaration)
  createBenchInstrumentDeclaration(@Session() session: UserSession) {
    return implement(iotCalibrationContract.createBenchInstrumentDeclaration).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(session.user, "createBenchInstrumentDeclaration");

        const result = await this.createBenchInstrumentDeclarationUseCase.execute(
          input,
          session.user.id,
        );

        if (result.isSuccess()) {
          return formatDates(result.value);
        }

        return throwOrpcFailure(result, this.logger, "createBenchInstrumentDeclaration");
      },
    );
  }

  @Implement(iotCalibrationContract.updateBenchInstrumentDeclaration)
  updateBenchInstrumentDeclaration(@Session() session: UserSession) {
    return implement(iotCalibrationContract.updateBenchInstrumentDeclaration).handler(
      async ({ input }) => {
        await this.calibrationFlag.requireEnabled(session.user, "updateBenchInstrumentDeclaration");

        const { declarationId, ...content } = input;
        const result = await this.updateBenchInstrumentDeclarationUseCase.execute(
          declarationId,
          content,
          session.user.id,
        );

        if (result.isSuccess()) {
          return formatDates(result.value);
        }

        return throwOrpcFailure(result, this.logger, "updateBenchInstrumentDeclaration");
      },
    );
  }
}
