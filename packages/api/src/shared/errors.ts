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

/**
 * Every reason code an app may turn into its own sentence, with the values that sentence needs.
 * This module and each code's schema depend on zod alone, so a client can load them without
 * the domain schemas.
 * An error with a listed code sends these values to the client in every environment, and only
 * the fields its schema declares.
 */
export const REASON_CODES = {
  UNIT_MISMATCH: zUnitMismatchDetails,
  ASSISTANT_UNAVAILABLE: z.object({}),
  ASSISTANT_PAUSED: z.object({}),
  ASSISTANT_DAILY_LIMIT: z.object({ limit: z.number(), resetsAt: z.iso.datetime() }),
  ASSISTANT_ANSWER_RUNNING: z.object({}),
  ASSISTANT_QUESTION_TOO_LONG: z.object({ maxLength: z.number() }),
  ASSISTANT_PAGE_UNAVAILABLE: z.object({}),
  ASSISTANT_CHANGE_CLOSED: z.object({}),
} satisfies Record<string, z.ZodObject>;

export type ReasonCode = keyof typeof REASON_CODES;

export type ReasonCodeDetails<C extends ReasonCode> = z.infer<(typeof REASON_CODES)[C]>;

export function isReasonCode(code: string): code is ReasonCode {
  return Object.keys(REASON_CODES).includes(code);
}

export const nameConflict = {
  CONFLICT: {
    message: "Check whether the name is taken. Choose a different name if needed.",
    data: z.object({ code: z.literal("REPOSITORY_DUPLICATE") }),
  },
};
