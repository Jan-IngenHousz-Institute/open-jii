import { StatusCodes } from "http-status-codes";

import { AppError } from "../../common/utils/fp-utils";

/**
 * Every refusal of the transfer route, each under a reason code the contract lists, so a
 * client moving several resources can say why each one stayed. The pre-flight gate and its
 * re-checks under lock refuse through the same methods.
 */
export class TransferRefusal {
  static disabled(): AppError {
    return AppError.reason(
      "Moving devices is not available yet",
      "TRANSFER_DISABLED",
      {},
      StatusCodes.FORBIDDEN,
    );
  }

  static notFound(): AppError {
    return AppError.reason("Resource not found", "TRANSFER_NOT_FOUND", {}, StatusCodes.NOT_FOUND);
  }

  static notManager(): AppError {
    return AppError.reason(
      "You cannot transfer this resource",
      "TRANSFER_NOT_MANAGER",
      {},
      StatusCodes.FORBIDDEN,
    );
  }

  static phoneDevice(): AppError {
    return AppError.reason(
      "A phone's own device stays with the person whose app registered it",
      "TRANSFER_PHONE_DEVICE",
      {},
    );
  }

  static sameOrganization(): AppError {
    return AppError.reason(
      "This resource already belongs to that organization",
      "TRANSFER_SAME_ORGANIZATION",
      {},
    );
  }

  static notSourceAdmin(): AppError {
    return AppError.reason(
      "Only an owner or admin of the organization that owns this resource can transfer it",
      "TRANSFER_NOT_SOURCE_ADMIN",
      {},
      StatusCodes.FORBIDDEN,
    );
  }

  static notTargetMember(): AppError {
    return AppError.reason(
      "You are not a member of the target organization",
      "TRANSFER_NOT_TARGET_MEMBER",
      {},
      StatusCodes.FORBIDDEN,
    );
  }
}
