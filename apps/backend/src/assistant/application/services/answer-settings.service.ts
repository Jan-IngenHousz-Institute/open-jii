import { Inject, Injectable, Logger } from "@nestjs/common";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { ASSISTANT_EFFORTS, ASSISTANT_MODELS } from "../../core/assistant-models";
import type { AssistantModel } from "../../core/assistant-models";
import { ANALYTICS_PORT } from "../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../core/ports/analytics.port";
import type { AnswerSettings } from "../../core/repositories/assistant-turn.repository";

const DEFAULTS = { model: "gpt-6-1-terra", effort: "medium", dailyQuestions: 40 } as const;

/** What an operator set in the payload of the `assistant-answers` flag. */
@Injectable()
export class AnswerSettingsService {
  private readonly logger = new Logger(AnswerSettingsService.name);
  private readonly zPayload = z
    .record(z.string(), z.unknown())
    .catch({})
    .pipe(
      z.object({
        model: z
          .enum(Object.keys(ASSISTANT_MODELS) as AssistantModel[])
          .catch(() => this.defaultOf("model")),
        effort: z.enum(ASSISTANT_EFFORTS).catch(() => this.defaultOf("effort")),
        dailyQuestions: z
          .int()
          .min(1)
          .max(1000)
          .catch(() => this.defaultOf("dailyQuestions")),
      }),
    );

  constructor(@Inject(ANALYTICS_PORT) private readonly analytics: AnalyticsPort) {}

  async read(): Promise<AnswerSettings> {
    const flag = await this.analytics.readEnvironmentFeatureFlag(FEATURE_FLAGS.ASSISTANT_ANSWERS);
    if (!flag.isEnabled) return { isPaused: true, ...DEFAULTS };
    return { isPaused: false, ...this.zPayload.parse(flag.payload) };
  }

  private defaultOf<K extends keyof typeof DEFAULTS>(setting: K) {
    this.logger.error({
      msg: "Assistant setting is missing or invalid, using the default",
      errorCode: ErrorCodes.ASSISTANT_SETTING_INVALID,
      setting,
      default: DEFAULTS[setting],
    });
    return DEFAULTS[setting];
  }
}
