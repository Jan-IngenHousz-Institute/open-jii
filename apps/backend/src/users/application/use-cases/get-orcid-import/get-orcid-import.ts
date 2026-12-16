import { Inject, Injectable, Logger } from "@nestjs/common";

import type { OrcidImportPreview } from "@repo/api/domains/user/orcid-import.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { AppError, Result, failure, success } from "../../../../common/utils/fp-utils";
import { ORCID_PORT } from "../../../core/ports/orcid.port";
import type { OrcidPort } from "../../../core/ports/orcid.port";
import { UserRepository } from "../../../core/repositories/user.repository";

/** What the caller's own public ORCID record offers their profile, read afresh. */
@Injectable()
export class GetOrcidImportUseCase {
  private readonly logger = new Logger(GetOrcidImportUseCase.name);

  constructor(
    private readonly userRepository: UserRepository,
    @Inject(ORCID_PORT) private readonly orcidPort: OrcidPort,
  ) {}

  async execute(userId: string): Promise<Result<OrcidImportPreview>> {
    const read = await this.read(userId);
    return read.isFailure() ? read : success(read.value.preview);
  }

  /** The preview, with the iD of the connection it was read through. */
  async read(userId: string): Promise<Result<{ orcidId: string; preview: OrcidImportPreview }>> {
    const profileResult = await this.userRepository.findUserProfile(userId);
    if (profileResult.isFailure()) {
      return profileResult;
    }
    if (!profileResult.value) {
      return failure(
        AppError.notFound("User profile not found", ErrorCodes.USER_PROFILE_NOT_FOUND),
      );
    }
    if (profileResult.value.activated !== true) {
      return failure(AppError.forbidden("A deactivated profile cannot import from ORCID"));
    }

    const orcidIdResult = await this.userRepository.findOrcidId(userId);
    if (orcidIdResult.isFailure()) {
      return orcidIdResult;
    }
    const orcidId = orcidIdResult.value;
    if (!orcidId) {
      return failure(
        AppError.notFound("No ORCID account is connected", ErrorCodes.ORCID_NOT_CONNECTED),
      );
    }

    const read = await this.orcidPort.readImport(orcidId);
    if (read.isFailure()) {
      this.logger.warn({
        msg: "ORCID record could not be read",
        operation: "getOrcidImport",
        userId,
        errorCode: read.error.code,
      });
      return read;
    }
    return success({ orcidId, preview: { record: read.value.record, notes: read.value.notes } });
  }
}
