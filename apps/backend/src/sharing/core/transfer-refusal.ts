import { StatusCodes } from "http-status-codes";

import type { TransferableResourceType } from "@repo/api/domains/sharing/transfer-org/sharing-transfer-org.schema";

import { AppError } from "../../common/utils/fp-utils";

export interface TransferredResource {
  resourceType: TransferableResourceType;
  resourceId: string;
}

/**
 * Every refusal of the transfer route, each under a reason code the contract lists, so a
 * client moving several resources can tell which one stayed and why. The pre-flight gate and
 * its re-checks under lock refuse through the same methods.
 */
export class TransferRefusal {
  static disabled(resource: TransferredResource): AppError {
    return AppError.reason(
      "Moving devices is not available yet",
      "TRANSFER_DISABLED",
      resource,
      StatusCodes.FORBIDDEN,
    );
  }

  static notFound(resource: TransferredResource): AppError {
    return AppError.reason(
      "Resource not found",
      "TRANSFER_NOT_FOUND",
      resource,
      StatusCodes.NOT_FOUND,
    );
  }

  static notManager(resource: TransferredResource): AppError {
    return AppError.reason(
      "You cannot transfer this resource",
      "TRANSFER_NOT_MANAGER",
      resource,
      StatusCodes.FORBIDDEN,
    );
  }

  static phoneDevice(resource: TransferredResource): AppError {
    return AppError.reason(
      "A phone's own device stays with the person whose app registered it",
      "TRANSFER_PHONE_DEVICE",
      resource,
    );
  }

  static sameOrganization(resource: TransferredResource, organizationId: string): AppError {
    return AppError.reason(
      "This resource already belongs to that organization",
      "TRANSFER_SAME_ORGANIZATION",
      { ...resource, organizationId },
    );
  }

  static notSourceAdmin(resource: TransferredResource): AppError {
    return AppError.reason(
      "Only an owner or admin of the organization that owns this resource can transfer it",
      "TRANSFER_NOT_SOURCE_ADMIN",
      resource,
      StatusCodes.FORBIDDEN,
    );
  }

  static notTargetMember(resource: TransferredResource, organizationId: string): AppError {
    return AppError.reason(
      "You are not a member of the target organization",
      "TRANSFER_NOT_TARGET_MEMBER",
      { ...resource, organizationId },
      StatusCodes.FORBIDDEN,
    );
  }
}
