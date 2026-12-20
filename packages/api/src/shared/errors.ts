import { z } from "zod";

export const zErrorResponse = z.object({
  message: z.string(),
});

export type ErrorResponse = z.infer<typeof zErrorResponse>;

/** The values of a `UNIT_MISMATCH` refusal: the unit on the port is not the device the request names. */
export const zUnitMismatchDetails = z.object({
  deviceSerial: z.string(),
  reportedSerial: z.string(),
});

/** The resource a transfer refusal is about, so a caller moving several can tell them apart. */
export const zTransferRefusalDetails = z.object({
  resourceType: z.string(),
  resourceId: z.string(),
});

/** The values of a transfer refused for its destination: the organization the caller chose. */
export const zTransferOrganizationRefusalDetails = zTransferRefusalDetails.extend({
  organizationId: z.string(),
});

/**
 * Every reason code an app may turn into its own sentence, with the values that sentence needs.
 * This module and each code's schema depend on zod alone, so a client can load them without
 * the domain schemas.
 * An error with a listed code sends these values to the client in every environment, and only
 * the fields its schema declares.
 */
export const REASON_CODES = {
  UNIT_MISMATCH: zUnitMismatchDetails,
  TRANSFER_DISABLED: zTransferRefusalDetails,
  TRANSFER_NOT_FOUND: zTransferRefusalDetails,
  TRANSFER_NOT_MANAGER: zTransferRefusalDetails,
  TRANSFER_PHONE_DEVICE: zTransferRefusalDetails,
  TRANSFER_SAME_ORGANIZATION: zTransferOrganizationRefusalDetails,
  TRANSFER_NOT_SOURCE_ADMIN: zTransferRefusalDetails,
  TRANSFER_NOT_TARGET_MEMBER: zTransferOrganizationRefusalDetails,
} satisfies Record<string, z.ZodObject>;

export type ReasonCode = keyof typeof REASON_CODES;

export type ReasonCodeDetails<C extends ReasonCode> = z.infer<(typeof REASON_CODES)[C]>;

export function isReasonCode(code: string): code is ReasonCode {
  return Object.keys(REASON_CODES).includes(code);
}
