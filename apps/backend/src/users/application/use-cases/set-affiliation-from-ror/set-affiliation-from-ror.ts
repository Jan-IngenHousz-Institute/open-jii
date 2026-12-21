import { Inject, Injectable, Logger } from "@nestjs/common";

import { PROFILE_AFFILIATION_MAX_LENGTH } from "@repo/api/domains/user/user.schema";
import type {
  SetAffiliationFromRorBody,
  SetAffiliationFromRorResponse,
} from "@repo/api/domains/user/user.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { ROR_PORT } from "../../../core/ports/ror.port";
import type { RorPort } from "../../../core/ports/ror.port";
import { SaveUserProfileService } from "../../services/save-user-profile/save-user-profile";

/**
 * Sets the caller's affiliation from a ROR record. The name and identifier come from the
 * backend's own read, never from the caller; `shownName` only refuses a write of a name the
 * caller did not see, and the `expected…` pair one over an affiliation saved since the pick began.
 */
@Injectable()
export class SetAffiliationFromRorUseCase {
  private readonly logger = new Logger(SetAffiliationFromRorUseCase.name);

  constructor(
    @Inject(ROR_PORT)
    private readonly rorPort: RorPort,
    private readonly saveUserProfile: SaveUserProfileService,
  ) {}

  async execute(
    userId: string,
    body: SetAffiliationFromRorBody,
  ): Promise<Result<SetAffiliationFromRorResponse>> {
    const { rorId, shownName, expectedAffiliation, expectedAffiliationRor } = body;

    const record = await this.rorPort.readOrganizationAfresh(rorId);
    if (record.isFailure()) {
      return record;
    }
    if (record.value.status !== "active") {
      await this.rorPort.forgetCachedSearches();
      return failure(
        AppError.badRequest(
          `ROR record ${rorId} is ${record.value.status}, not active`,
          ErrorCodes.ROR_RECORD_NOT_ACTIVE,
        ),
      );
    }

    const { name } = record.value.organization;
    if (name !== shownName) {
      await this.rorPort.forgetCachedSearches();
      return failure(
        AppError.conflict(`ROR record ${rorId} has changed: name`, ErrorCodes.ROR_RECORD_CHANGED),
      );
    }
    if (name.length > PROFILE_AFFILIATION_MAX_LENGTH) {
      return failure(
        AppError.badRequest(
          `ROR's name for ${rorId} is longer than an affiliation holds (${PROFILE_AFFILIATION_MAX_LENGTH} characters)`,
        ),
      );
    }

    const saved = await this.saveUserProfile.save(
      userId,
      { affiliation: name },
      { rorId, expectedAffiliation, expectedAffiliationRor },
    );
    if (saved.isFailure()) {
      return saved;
    }

    this.logger.log({
      msg: "Affiliation set from ROR",
      operation: "setAffiliationFromRor",
      userId,
      rorId,
      status: "success",
    });
    return success({ affiliation: name, affiliationRor: rorId });
  }
}
