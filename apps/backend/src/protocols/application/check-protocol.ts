import type { Logger } from "@nestjs/common";

import { checkProtocol } from "@repo/api/domains/protocol/protocol-validator";

import { AppError, ProtocolValidationError } from "../../common/utils/fp-utils";

export function validateWrite(code: unknown, family: string, strict: boolean, logger: Logger) {
  if (code == null)
    return AppError.badRequest("Protocol code is required", "PROTOCOL_CODE_REQUIRED");
  const result = checkProtocol(code, family, strict);
  if (result.issues.length) {
    logger.warn({
      operation: "validateProtocolCode",
      profile: result.plan?.profile,
      model: result.plan?.model,
      valid: result.valid,
      rules: result.issues.map((i) => i.rule),
    });
  }
  if (!result.valid)
    return new ProtocolValidationError(result.issues.map(({ rule, path }) => ({ rule, path })));
}
