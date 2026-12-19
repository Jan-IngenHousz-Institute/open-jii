import { z } from "zod";

export const zErrorResponse = z.object({
  message: z.string(),
});

export type ErrorResponse = z.infer<typeof zErrorResponse>;

export const nameConflict = {
  CONFLICT: {
    message: "Check whether the name is taken. Choose a different name if needed.",
    data: z.object({ code: z.literal("REPOSITORY_DUPLICATE") }),
  },
};
