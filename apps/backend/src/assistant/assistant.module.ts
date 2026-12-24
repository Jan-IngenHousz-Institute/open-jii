import { Module } from "@nestjs/common";
import type { MiddlewareConsumer, NestModule } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";

import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { DatabricksModule } from "../common/modules/databricks/databricks.module";
import { DatabricksResponsesService } from "../common/modules/databricks/services/gateway/responses.service";
import { ExperimentModule } from "../experiments/experiment.module";
import { LibraryModule } from "../library/library.module";
import { SearchModule } from "../search/search.module";
import { AnswerGuidesService } from "./application/services/answer-guides.service";
import { AnswerLogRetentionService } from "./application/services/answer-log-retention.service";
import { AnswerMemoryService } from "./application/services/answer-memory.service";
import { AnswerRunnerService } from "./application/services/answer-runner.service";
import { AnswerSettingsService } from "./application/services/answer-settings.service";
import { AnswerToolsService } from "./application/services/answer-tools.service";
import { AssistantGuidesService } from "./application/services/assistant-guides.service";
import { PageReaderService } from "./application/services/page-reader.service";
import { TurnWatchService } from "./application/services/turn-watch.service";
import { DeleteMemoryUseCase } from "./application/use-cases/delete-memory/delete-memory";
import { DeleteThreadUseCase } from "./application/use-cases/delete-thread/delete-thread";
import { GetPreferencesUseCase } from "./application/use-cases/get-preferences/get-preferences";
import { GetStatusUseCase } from "./application/use-cases/get-status/get-status";
import { GetThreadUseCase } from "./application/use-cases/get-thread/get-thread";
import { ListMemoriesUseCase } from "./application/use-cases/list-memories/list-memories";
import { ListThreadsUseCase } from "./application/use-cases/list-threads/list-threads";
import { RecordFeedbackUseCase } from "./application/use-cases/record-feedback/record-feedback";
import { RenameThreadUseCase } from "./application/use-cases/rename-thread/rename-thread";
import { SendQuestionUseCase } from "./application/use-cases/send-question/send-question";
import { StopTurnUseCase } from "./application/use-cases/stop-turn/stop-turn";
import { UpdatePreferencesUseCase } from "./application/use-cases/update-preferences/update-preferences";
import { WatchTurnUseCase } from "./application/use-cases/watch-turn/watch-turn";
import { ANALYTICS_PORT } from "./core/ports/analytics.port";
import { ANSWER_MODEL } from "./core/ports/answer-model.port";
import { AssistantMemoryRepository } from "./core/repositories/assistant-memory.repository";
import { AssistantPreferencesRepository } from "./core/repositories/assistant-preferences.repository";
import { AssistantThreadRepository } from "./core/repositories/assistant-thread.repository";
import { AssistantTurnRepository } from "./core/repositories/assistant-turn.repository";
import { AssistantController } from "./presentation/assistant.controller";

@Module({
  imports: [AnalyticsModule, DatabricksModule, ExperimentModule, LibraryModule, SearchModule],
  controllers: [AssistantController],
  providers: [
    { provide: ANALYTICS_PORT, useExisting: AnalyticsAdapter },
    { provide: ANSWER_MODEL, useExisting: DatabricksResponsesService },
    AnswerSettingsService,
    AnswerRunnerService,
    AnswerToolsService,
    AnswerMemoryService,
    PageReaderService,
    AnswerLogRetentionService,
    TurnWatchService,
    AssistantThreadRepository,
    AssistantTurnRepository,
    AssistantPreferencesRepository,
    AssistantMemoryRepository,
    AssistantGuidesService,
    AnswerGuidesService,
    ListThreadsUseCase,
    GetThreadUseCase,
    RenameThreadUseCase,
    DeleteThreadUseCase,
    SendQuestionUseCase,
    WatchTurnUseCase,
    StopTurnUseCase,
    GetStatusUseCase,
    RecordFeedbackUseCase,
    GetPreferencesUseCase,
    UpdatePreferencesUseCase,
    ListMemoriesUseCase,
    DeleteMemoryUseCase,
  ],
})
export class AssistantModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Before the guards, so a refusal says it too.
    consumer
      .apply((_request: Request, response: Response, next: NextFunction) => {
        response.setHeader("Cache-Control", "no-store");
        next();
      })
      .forRoutes(AssistantController);
  }
}
