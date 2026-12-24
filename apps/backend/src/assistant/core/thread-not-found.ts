import { AppError } from "../../common/utils/fp-utils";

/** The same answer for a missing thread and someone else's, so an id reveals nothing. */
export const threadNotFound = () => AppError.notFound("Thread not found");
