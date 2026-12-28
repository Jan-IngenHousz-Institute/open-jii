import { AppError } from "../../common/utils/fp-utils";

/** The same for a change that was never made and for one of someone else. */
export const changeNotFound = () => AppError.notFound("Change not found");

/** The proposal was applied, rejected or expired, or it is not the one that was shown. */
export const changeClosed = () =>
  AppError.reason("This proposal is closed", "ASSISTANT_CHANGE_CLOSED", {}, 409);
