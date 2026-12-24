import { Module } from "@nestjs/common";
import type { MiddlewareConsumer, NestModule } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";

import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { AnalyticsModule } from "../common/modules/analytics/analytics.module";
import { DatabricksModule } from "../common/modules/databricks/databricks.module";
import { DatabricksResponsesService } from "../common/modules/databricks/services/gateway/responses.service";
import { ExperimentModule } from "../experiments/experiment.module";
import { LibraryModule } from "../library/library.module";
import { MacroModule } from "../macros/macro.module";
import { ProtocolModule } from "../protocols/protocol.module";
import { SearchModule } from "../search/search.module";
import { WorkbookModule } from "../workbooks/workbook.module";
import { AnswerChangesService } from "./application/services/answer-changes.service";
import { AnswerGuidesService } from "./application/services/answer-guides.service";
import { AnswerLogRetentionService } from "./application/services/answer-log-retention.service";
import { AnswerMemoryService } from "./application/services/answer-memory.service";
import { AnswerRunnerService } from "./application/services/answer-runner.service";
import { AnswerSettingsService } from "./application/services/answer-settings.service";
import { AnswerToolsService } from "./application/services/answer-tools.service";
import { AssistantCallersService } from "./application/services/assistant-callers.service";
import { AssistantGuidesService } from "./application/services/assistant-guides.service";
import { ChangeCheckService } from "./application/services/change-check.service";
import { ChangeRoutesService } from "./application/services/change-routes.service";
import { ChangeSenderService } from "./application/services/change-sender.service";
import { ChangeUndoService } from "./application/services/change-undo.service";
import { ChangeViewService } from "./application/services/change-view.service";
import { EditedItemsService } from "./application/services/edited-items.service";
import { PageReaderService } from "./application/services/page-reader.service";
import { TurnWatchService } from "./application/services/turn-watch.service";
import { ApplyChangeUseCase } from "./application/use-cases/apply-change/apply-change";
import { DeleteMemoryUseCase } from "./application/use-cases/delete-memory/delete-memory";
import { DeleteThreadUseCase } from "./application/use-cases/delete-thread/delete-thread";
import { GetChangeUseCase } from "./application/use-cases/get-change/get-change";
import { GetPreferencesUseCase } from "./application/use-cases/get-preferences/get-preferences";
import { GetStatusUseCase } from "./application/use-cases/get-status/get-status";
import { GetThreadUseCase } from "./application/use-cases/get-thread/get-thread";
import { ListMemoriesUseCase } from "./application/use-cases/list-memories/list-memories";
import { ListThreadsUseCase } from "./application/use-cases/list-threads/list-threads";
import { RecordFeedbackUseCase } from "./application/use-cases/record-feedback/record-feedback";
import { RejectChangeUseCase } from "./application/use-cases/reject-change/reject-change";
import { RenameThreadUseCase } from "./application/use-cases/rename-thread/rename-thread";
import { SendQuestionUseCase } from "./application/use-cases/send-question/send-question";
import { StopTurnUseCase } from "./application/use-cases/stop-turn/stop-turn";
import { UndoChangeUseCase } from "./application/use-cases/undo-change/undo-change";
import { UndoTurnUseCase } from "./application/use-cases/undo-turn/undo-turn";
import { UpdatePreferencesUseCase } from "./application/use-cases/update-preferences/update-preferences";
import { WatchTurnUseCase } from "./application/use-cases/watch-turn/watch-turn";
import { ANALYTICS_PORT } from "./core/ports/analytics.port";
import { ANSWER_MODEL } from "./core/ports/answer-model.port";
import { AssistantChangeRepository } from "./core/repositories/assistant-change.repository";
import { AssistantItemRepository } from "./core/repositories/assistant-item.repository";
import { AssistantMemoryRepository } from "./core/repositories/assistant-memory.repository";
import { AssistantPreferencesRepository } from "./core/repositories/assistant-preferences.repository";
import { AssistantThreadRepository } from "./core/repositories/assistant-thread.repository";
import { AssistantTurnRepository } from "./core/repositories/assistant-turn.repository";
import { AssistantController } from "./presentation/assistant.controller";

@Module({
  imports: [
    AnalyticsModule,
    DatabricksModule,
    ExperimentModule,
    LibraryModule,
    MacroModule,
    ProtocolModule,
    SearchModule,
    WorkbookModule,
  ],
  controllers: [AssistantController],
  providers: [
    { provide: ANALYTICS_PORT, useExisting: AnalyticsAdapter },
    { provide: ANSWER_MODEL, useExisting: DatabricksResponsesService },
    AnswerSettingsService,
    AnswerRunnerService,
    AnswerToolsService,
    AnswerChangesService,
    AssistantCallersService,
    ChangeCheckService,
    ChangeRoutesService,
    ChangeSenderService,
    ChangeUndoService,
    ChangeViewService,
    EditedItemsService,
    AnswerMemoryService,
    PageReaderService,
    AnswerLogRetentionService,
    TurnWatchService,
    AssistantThreadRepository,
    AssistantTurnRepository,
    AssistantPreferencesRepository,
    AssistantChangeRepository,
    AssistantItemRepository,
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
    GetChangeUseCase,
    ApplyChangeUseCase,
    RejectChangeUseCase,
    UndoChangeUseCase,
    UndoTurnUseCase,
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
