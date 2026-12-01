import { Injectable, Logger } from "@nestjs/common";
import { AfterHook, Hook } from "@thallesp/nestjs-better-auth";
import type { AuthHookContext } from "@thallesp/nestjs-better-auth";
import { APIError } from "better-auth/api";
import { z } from "zod";

import { CarryEmailChangeUseCase } from "../../application/use-cases/carry-email-change/carry-email-change";

/**
 * Carries what waits for an account's old address over to its new one once Better Auth
 * has changed it. The old address exists nowhere after the change except in the session
 * the route's own middleware loaded before it, which after-hooks still see.
 */
@Hook()
@Injectable()
export class EmailChangeAuthHook {
  private readonly logger = new Logger(EmailChangeAuthHook.name);

  constructor(private readonly carryEmailChangeUseCase: CarryEmailChangeUseCase) {}

  /** Guarded throughout, like `AccountSecurityAuthHook`: the address has already changed. */
  @AfterHook("/email-otp/change-email")
  async carryEmailChange(ctx: AuthHookContext) {
    try {
      if (ctx.context.returned instanceof APIError) return;

      const previousEmail = ctx.context.session?.user.email;
      const user = ctx.context.newSession?.user;
      if (!previousEmail || !user) return;
      if (previousEmail.toLowerCase() === user.email.toLowerCase()) return;
      // Registration gives an ORCID sign-up its first address; there is nothing to carry.
      if (!z.string().email().safeParse(previousEmail).success) return;

      await this.carryEmailChangeUseCase.execute({
        userId: user.id,
        previousEmail,
        newEmail: user.email,
      });
    } catch (error) {
      this.logger.warn({
        msg: "Failed to carry an email change over, the change stands",
        operation: "carry-email-change",
        error,
      });
    }
  }
}
