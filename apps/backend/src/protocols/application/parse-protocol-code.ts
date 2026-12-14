import type { Logger } from "@nestjs/common";

import { zJsonValue } from "@repo/api/domains/protocol/protocol.schema";
import type { JsonValue } from "@repo/api/domains/protocol/protocol.schema";

import { ErrorCodes } from "../../common/utils/error-codes";

export function parseProtocolCode(code: unknown, logger: Logger): JsonValue {
  // Only an absent value falls back: 0, false, and "" are valid JSON
  // documents under the widened contract and must pass through.
  if (code === null || code === undefined) {
    return [{}];
  }

  // oRPC walks this value again through zProtocol on output. The duplicate
  // validation is deliberate: this boundary turns corrupt stored data into a
  // safe fallback instead of allowing output validation to surface a 500.
  const parsed = zJsonValue.safeParse(code);
  if (!parsed.success) {
    logger.error({
      msg: "Failed to parse protocol code",
      errorCode: ErrorCodes.BAD_REQUEST,
      operation: "parseProtocolCode",
      error: parsed.error,
    });
    return [{}];
  }

  return parsed.data;
}
