import { HttpException, UnauthorizedException } from "@nestjs/common";
import type { McpContext } from "@nestjs/mcp";

import type { AppError, Failure } from "../common/utils/fp-utils";

/** The openJII user a verified access token was issued for. */
export function mcpUserId(context: Pick<McpContext, "authInfo">): string {
  const userId = context.authInfo?.extra?.userId;
  if (typeof userId !== "string") {
    throw new UnauthorizedException("This tool needs a signed-in openJII user");
  }
  return userId;
}

/** A use-case failure as the tool error the model reads; anything else stays an internal error. */
export function throwMcpFailure(failure: Failure<AppError>): never {
  throw new HttpException(failure.error.message, failure.error.statusCode);
}
