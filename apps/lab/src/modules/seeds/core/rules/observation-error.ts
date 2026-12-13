import { z } from "zod";

export function observationErrorMessage(error: unknown) {
	if (error instanceof z.ZodError)
		return error.issues.map((issue) => issue.message).join(". ");
	return error instanceof Error
		? error.message
		: "Observation could not be saved. Please retry.";
}
