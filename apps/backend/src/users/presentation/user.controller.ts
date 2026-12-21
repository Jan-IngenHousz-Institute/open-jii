import { Controller, Logger, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { userContract } from "@repo/api/domains/user/user.contract";

import { SignedInUserThrottlerGuard } from "../../common/guards/signed-in-user-throttler.guard";
import { formatDates, formatDatesList } from "../../common/utils/date-formatter";
import { AppError } from "../../common/utils/fp-utils";
import { throwOrpcError, throwOrpcFailure } from "../../common/utils/orpc-fp";
import { CreateUserProfileUseCase } from "../application/use-cases/create-user-profile/create-user-profile";
import { DeleteUserUseCase } from "../application/use-cases/delete-user/delete-user";
import { GetDeletionBlockersUseCase } from "../application/use-cases/get-deletion-blockers/get-deletion-blockers";
import { GetOrcidImportUseCase } from "../application/use-cases/get-orcid-import/get-orcid-import";
import { GetUserProfileUseCase } from "../application/use-cases/get-user-profile/get-user-profile";
import { GetUserUseCase } from "../application/use-cases/get-user/get-user";
import { ImportFromOrcidUseCase } from "../application/use-cases/import-from-orcid/import-from-orcid";
import { SearchUsersUseCase } from "../application/use-cases/search-users/search-users";
import { SetAffiliationFromRorUseCase } from "../application/use-cases/set-affiliation-from-ror/set-affiliation-from-ror";

@Controller()
export class UserController {
  private readonly logger = new Logger(UserController.name);

  constructor(
    private readonly createUserProfileUseCase: CreateUserProfileUseCase,
    private readonly searchUsersUseCase: SearchUsersUseCase,
    private readonly getUserUseCase: GetUserUseCase,
    private readonly getUserProfileUseCase: GetUserProfileUseCase,
    private readonly deleteUserUseCase: DeleteUserUseCase,
    private readonly getDeletionBlockersUseCase: GetDeletionBlockersUseCase,
    private readonly getOrcidImportUseCase: GetOrcidImportUseCase,
    private readonly importFromOrcidUseCase: ImportFromOrcidUseCase,
    private readonly setAffiliationFromRorUseCase: SetAffiliationFromRorUseCase,
  ) {}

  @Implement(userContract.deleteUser)
  deleteUser(@Session() session: UserSession) {
    return implement(userContract.deleteUser).handler(async ({ input }) => {
      // Account deletion is self-service only: the id names whose account to erase,
      // and it has to be the caller's own. Refuse before the use case runs, because
      // the use case distinguishes a missing user with a 404 — checking ownership
      // second would turn this route into an oracle for whether an arbitrary account
      // id exists.
      if (input.id !== session.user.id) {
        return throwOrpcError(
          AppError.forbidden("You can only delete your own account"),
          this.logger,
          "deleteUser",
        );
      }

      const result = await this.deleteUserUseCase.execute(input.id);
      if (result.isSuccess()) {
        this.logger.log({
          msg: "User deleted",
          operation: "deleteUser",
          userId: input.id,
          status: "success",
        });
        return undefined;
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(userContract.getDeletionBlockers)
  getDeletionBlockers(@Session() session: UserSession) {
    return implement(userContract.getDeletionBlockers).handler(async ({ input }) => {
      if (input.id !== session.user.id) {
        return throwOrpcError(
          AppError.forbidden("You can only view your own deletion blockers"),
          this.logger,
          "getDeletionBlockers",
        );
      }

      const result = await this.getDeletionBlockersUseCase.execute(input.id);
      if (result.isSuccess()) {
        return result.value;
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(userContract.searchUsers)
  searchUsers(@Session() session: UserSession) {
    return implement(userContract.searchUsers).handler(async ({ input }) => {
      const result = await this.searchUsersUseCase.execute(session.user.id, {
        query: input.query,
        limit: input.limit,
        offset: input.offset,
      });
      if (result.isSuccess()) {
        return formatDatesList(result.value);
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(userContract.getUser)
  getUser(@Session() session: UserSession) {
    return implement(userContract.getUser).handler(async ({ input }) => {
      const result = await this.getUserUseCase.execute(session.user.id, input.id);
      if (result.isSuccess()) {
        return formatDates(result.value);
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(userContract.createUserProfile)
  createUserProfile(@Session() session: UserSession) {
    return implement(userContract.createUserProfile).handler(async ({ input }) => {
      const result = await this.createUserProfileUseCase.execute(input, session.user.id);
      if (result.isSuccess()) {
        this.logger.log({
          msg: "User profile created",
          operation: "createUserProfile",
          userId: session.user.id,
          status: "success",
        });
        return {};
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(userContract.getUserProfile)
  getUserProfile(@Session() session: UserSession) {
    return implement(userContract.getUserProfile).handler(async ({ input }) => {
      const result = await this.getUserProfileUseCase.execute(input.id, session.user.id);
      if (result.isSuccess()) {
        return result.value;
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(userContract.getOrcidImport)
  @UseGuards(SignedInUserThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  getOrcidImport(@Session() session: UserSession) {
    return implement(userContract.getOrcidImport).handler(async () => {
      const result = await this.getOrcidImportUseCase.execute(session.user.id);
      if (result.isSuccess()) {
        return result.value;
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(userContract.importFromOrcid)
  @UseGuards(SignedInUserThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  importFromOrcid(@Session() session: UserSession) {
    return implement(userContract.importFromOrcid).handler(async ({ input }) => {
      const result = await this.importFromOrcidUseCase.execute(session.user.id, input);
      if (result.isSuccess()) {
        return result.value;
      }
      return throwOrpcFailure(result, this.logger);
    });
  }

  @Implement(userContract.setAffiliationFromRor)
  @UseGuards(SignedInUserThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  setAffiliationFromRor(@Session() session: UserSession) {
    return implement(userContract.setAffiliationFromRor).handler(async ({ input }) => {
      const result = await this.setAffiliationFromRorUseCase.execute(session.user.id, input);
      if (result.isSuccess()) {
        return result.value;
      }
      return throwOrpcFailure(result, this.logger);
    });
  }
}
