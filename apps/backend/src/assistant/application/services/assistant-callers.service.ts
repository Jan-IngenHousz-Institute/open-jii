import { Inject, Injectable } from "@nestjs/common";

import { FEATURE_FLAGS } from "@repo/analytics";
import type { FlagUser } from "@repo/analytics";

import type { AssistantCaller } from "../../../common/modules/mcp/services/auth/session-authority";
import { ANALYTICS_PORT } from "../../core/ports/analytics.port";
import type { AnalyticsPort } from "../../core/ports/analytics.port";
import { AssistantPreferencesRepository } from "../../core/repositories/assistant-preferences.repository";
import { AssistantTurnRepository } from "../../core/repositories/assistant-turn.repository";
import type { TurnLease } from "../../core/repositories/assistant-turn.repository";

/** Says what the assistant may do for a researcher. Asked before every step, so it is never old. */
@Injectable()
export class AssistantCallersService {
  constructor(
    @Inject(ANALYTICS_PORT) private readonly analytics: AnalyticsPort,
    private readonly preferences: AssistantPreferencesRepository,
    private readonly turns: AssistantTurnRepository,
  ) {}

  /** For what the researcher clicks. */
  forClick({ id, email }: FlagUser): AssistantCaller {
    return {
      userId: id,
      mayUseAssistant: () =>
        this.analytics.isFeatureFlagEnabled(FEATURE_FLAGS.RESEARCH_ASSISTANT, { id, email }),
      // When the setting cannot be read, the researcher is asked.
      changesWithoutAsking: async () => {
        const preferences = await this.preferences.find(id);
        return preferences.isSuccess() && preferences.value.allowChanges;
      },
    };
  }

  /** For what the model does. It can change nothing once its answer is over. */
  forAnswer(researcher: FlagUser, lease: TurnLease): AssistantCaller {
    return {
      ...this.forClick(researcher),
      holdForWrite: (tx) => this.turns.isHeld(tx, lease),
    };
  }
}
