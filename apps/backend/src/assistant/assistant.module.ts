import { Module } from "@nestjs/common";

import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { DeleteThreadUseCase } from "./application/use-cases/delete-thread/delete-thread";
import { GetPreferencesUseCase } from "./application/use-cases/get-preferences/get-preferences";
import { GetThreadUseCase } from "./application/use-cases/get-thread/get-thread";
import { ListThreadsUseCase } from "./application/use-cases/list-threads/list-threads";
import { RecordFeedbackUseCase } from "./application/use-cases/record-feedback/record-feedback";
import { RenameThreadUseCase } from "./application/use-cases/rename-thread/rename-thread";
import { UpdatePreferencesUseCase } from "./application/use-cases/update-preferences/update-preferences";
import { ANALYTICS_PORT } from "./core/ports/analytics.port";
import { AssistantPreferencesRepository } from "./core/repositories/assistant-preferences.repository";
import { AssistantThreadRepository } from "./core/repositories/assistant-thread.repository";
import { AssistantController } from "./presentation/assistant.controller";

@Module({
  imports: [AnalyticsModule],
  controllers: [AssistantController],
  providers: [
    { provide: ANALYTICS_PORT, useExisting: AnalyticsAdapter },
    AssistantThreadRepository,
    AssistantPreferencesRepository,
    ListThreadsUseCase,
    GetThreadUseCase,
    RenameThreadUseCase,
    DeleteThreadUseCase,
    RecordFeedbackUseCase,
    GetPreferencesUseCase,
    UpdatePreferencesUseCase,
  ],
})
export class AssistantModule {}
