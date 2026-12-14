import type { AgentFunctionContext } from "@nestjs/ai";
import { HttpException, Injectable, UnauthorizedException } from "@nestjs/common";
import type { McpContext } from "@nestjs/mcp";
import { z } from "zod";

import type { AppError, Failure } from "../common/utils/fp-utils";
import { UserRepository } from "../users/core/repositories/user.repository";

export type ReadContext = McpContext | AgentFunctionContext<{ user?: { id: string } }>;

const userIdSchema = z.guid();

@Injectable()
export class McpCaller {
  constructor(private readonly users: UserRepository) {}

  async resolve(context: Pick<McpContext, "authInfo"> | ReadContext) {
    const userId = userIdSchema.safeParse(
      "toolCallId" in context ? context.request?.user?.id : context.authInfo?.extra?.userId,
    );
    if (userId.success) {
      const account = await this.users.findOpenAccount(userId.data);
      if (account.isFailure()) {
        throwMcpFailure(account);
      }
      if (account.value) {
        return account.value;
      }
    }
    throw new UnauthorizedException("This tool needs an active openJII account.");
  }
}

export function throwMcpFailure(failure: Failure<AppError>): never {
  // The code names the failure for the error report, which leaves the message out.
  throw Object.assign(new HttpException(failure.error.message, failure.error.statusCode), {
    code: failure.error.code,
  });
}
