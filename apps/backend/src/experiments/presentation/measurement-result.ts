import { throwMcpFailure } from "../../authorization/mcp-caller";
import { OperationCancelledException } from "../../common/modules/mcp/services/dispatch/internal-operation-dispatch";
import { OperationGuidance } from "../../common/modules/mcp/services/dispatch/operation-guidance";
import type { Result } from "../../common/utils/fp-utils";

export function measurementResult<T>(result: Result<T>): T {
  if (result.isSuccess()) return result.value;
  const { code, statusCode, message } = result.error;
  if (code === "READ_CANCELLED") throw new OperationCancelledException();
  // Guard messages can contain resource IDs. Only authored guidance goes to generated tools.
  if (code === "READ_ACCESS_DENIED") throwMcpFailure(result);
  switch (statusCode) {
    case 400:
    case 403:
    case 404:
    case 409:
    case 413:
      throw new OperationGuidance(statusCode, message);
    default:
      throwMcpFailure(result);
  }
}
