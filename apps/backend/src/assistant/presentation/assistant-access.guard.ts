import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { UserSession } from "@thallesp/nestjs-better-auth";
import type { Request } from "express";

import { FEATURE_FLAGS } from "@repo/analytics";
import type { ReasonCode } from "@repo/api/shared/errors";

import { ANALYTICS_PORT } from "../core/ports/analytics.port";
import type { AnalyticsPort } from "../core/ports/analytics.port";

/** The assistant stays dark until PostHog targets someone. The session guard runs first. */
@Injectable()
export class AssistantAccessGuard implements CanActivate {
  constructor(@Inject(ANALYTICS_PORT) private readonly analytics: AnalyticsPort) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { session } = context.switchToHttp().getRequest<Request & { session?: UserSession }>();
    const isEnabled =
      session !== undefined &&
      (await this.analytics.isFeatureFlagEnabled(FEATURE_FLAGS.RESEARCH_ASSISTANT, session.user));

    if (!isEnabled) {
      throw new ForbiddenException({
        message: "The assistant is not available for your account",
        code: "ASSISTANT_UNAVAILABLE" satisfies ReasonCode,
      });
    }
    return true;
  }
}
