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

const zPayload = z.object({
  model: z.enum(Object.keys(ASSISTANT_MODELS) as AssistantModel[]),
  effort: z.enum(ASSISTANT_EFFORTS),
  dailyQuestions: z.int().min(1).max(1000),
});

/** What an operator set in the payload of the `assistant-answers` flag. */
@Injectable()
export class AnswerSettingsService {
  private readonly logger = new Logger(AnswerSettingsService.name);

  constructor(@Inject(ANALYTICS_PORT) private readonly analytics: AnalyticsPort) {}

  async read(): Promise<AnswerSettings> {
    const flag = await this.analytics.readEnvironmentFeatureFlag(FEATURE_FLAGS.ASSISTANT_ANSWERS);
    if (!flag.isEnabled) return { isPaused: true, ...DEFAULTS };

    const payload = z.record(z.string(), z.unknown()).safeParse(flag.payload).data ?? {};
    return {
      isPaused: false,
      model: this.valueOf("model", payload),
      effort: this.valueOf("effort", payload),
      dailyQuestions: this.valueOf("dailyQuestions", payload),
    };
  }

  private valueOf<K extends keyof typeof DEFAULTS>(
    setting: K,
    payload: Record<string, unknown>,
  ): z.infer<typeof zPayload>[K] {
    const value = zPayload.shape[setting].safeParse(payload[setting]);
    if (value.success) return value.data as z.infer<typeof zPayload>[K];

    this.logger.error({
      msg: "Assistant setting is missing or invalid, using the default",
      errorCode: ErrorCodes.ASSISTANT_SETTING_INVALID,
      setting,
      default: DEFAULTS[setting],
    });
    return DEFAULTS[setting];
  }
}
