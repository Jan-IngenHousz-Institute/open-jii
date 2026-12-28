import { Injectable } from "@nestjs/common";

import type { AssistantPreferences } from "@repo/api/domains/assistant/assistant.schema";

import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantPreferencesRepository } from "../../../core/repositories/assistant-preferences.repository";

@Injectable()
export class UpdatePreferencesUseCase {
  constructor(private readonly repository: AssistantPreferencesRepository) {}

  execute(
    userId: string,
    preferences: AssistantPreferences,
  ): Promise<Result<AssistantPreferences>> {
    return this.repository.save(userId, preferences);
  }
}
