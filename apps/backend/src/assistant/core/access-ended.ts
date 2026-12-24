import type { AssistantAccessEnded } from "../../common/modules/mcp/services/auth/session-authority";
import { AppError } from "../../common/utils/fp-utils";

/** The refusal the researcher gets anywhere else once they may not use the assistant. */
export function accessEnded(error: AssistantAccessEnded): AppError {
  const { message } = error;
  return error.getStatus() === 401 ? AppError.unauthorized(message) : AppError.forbidden(message);
}
