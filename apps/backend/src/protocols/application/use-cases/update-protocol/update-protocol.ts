import { Injectable, Logger } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import { Result, success, failure, AppError } from "../../../../common/utils/fp-utils";
import { hasChanges, staleSource } from "../../../../common/utils/revision";
import { ProtocolDto, UpdateProtocolDto } from "../../../core/models/protocol.model";
import { ProtocolRepository } from "../../../core/repositories/protocol.repository";
import { validateWrite } from "../../check-protocol";

@Injectable()
export class UpdateProtocolUseCase {
  private readonly logger = new Logger(UpdateProtocolUseCase.name);

  constructor(private readonly protocolRepository: ProtocolRepository) {}

  async execute(
    id: string,
    updateProtocolDto: UpdateProtocolDto,
    userId: string,
    strict = false,
  ): Promise<Result<ProtocolDto>> {
    this.logger.log({
      msg: "Updating protocol",
      operation: "updateProtocol",
      protocolId: id,
      userId,
    });

    // Check if protocol exists
    const existingProtocolResult = await this.protocolRepository.findForValidation(id);

    if (existingProtocolResult.isFailure()) {
      return existingProtocolResult;
    }

    const protocol = existingProtocolResult.value;
    if (!protocol) {
      this.logger.warn({
        msg: "Attempt to update non-existent protocol",
        errorCode: ErrorCodes.PROTOCOL_NOT_FOUND,
        operation: "updateProtocol",
        protocolId: id,
      });
      return failure(AppError.notFound(`Protocol not found`));
    }

    if (!hasChanges(updateProtocolDto))
      return failure(AppError.badRequest("Provide at least one change."));

    const family = updateProtocolDto.family ?? protocol.family;
    const code = updateProtocolDto.code === undefined ? protocol.code : updateProtocolDto.code;
    const codeChanged = !isDeepStrictEqual(protocol.code, code);
    if (family !== protocol.family || codeChanged) {
      const invalid = validateWrite(code, family, strict, this.logger);
      if (invalid) return failure(invalid);
    }
    const updateResult = await this.protocolRepository.update(
      id,
      codeChanged ? updateProtocolDto : { ...updateProtocolDto, code: undefined },
      protocol,
    );

    if (updateResult.isFailure()) {
      return updateResult;
    }

    const protocols = updateResult.value;
    if (protocols.length === 0) {
      if (updateProtocolDto.expectedRevision !== undefined) return failure(staleSource());
      this.logger.error({
        msg: "Failed to update protocol",
        errorCode: ErrorCodes.PROTOCOL_UPDATE_FAILED,
        operation: "updateProtocol",
        protocolId: id,
      });
      return failure(AppError.conflict("Protocol changed during validation"));
    }

    this.logger.log({
      msg: "Protocol updated successfully",
      operation: "updateProtocol",
      protocolId: id,
      status: "success",
    });
    return success(protocols[0]);
  }
}
