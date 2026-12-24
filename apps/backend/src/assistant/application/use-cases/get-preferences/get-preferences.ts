import { Injectable } from "@nestjs/common";

import type { AssistantPreferences } from "@repo/api/domains/assistant/assistant.schema";

import type { Result } from "../../../../common/utils/fp-utils";
import { AssistantPreferencesRepository } from "../../../core/repositories/assistant-preferences.repository";

@Injectable()
export class GetPreferencesUseCase {
  constructor(private readonly repository: AssistantPreferencesRepository) {}

  execute(userId: string): Promise<Result<AssistantPreferences>> {
    return this.repository.find(userId);
  }
}
