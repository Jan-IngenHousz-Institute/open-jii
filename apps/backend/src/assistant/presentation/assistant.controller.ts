import { Controller, Logger, UseGuards } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";

import { assistantContract } from "@repo/api/domains/assistant/assistant.contract";

import { InteractiveSessionGuard } from "../../common/guards/interactive-session.guard";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { DeleteThreadUseCase } from "../application/use-cases/delete-thread/delete-thread";
import { GetPreferencesUseCase } from "../application/use-cases/get-preferences/get-preferences";
import { GetThreadUseCase } from "../application/use-cases/get-thread/get-thread";
import { ListThreadsUseCase } from "../application/use-cases/list-threads/list-threads";
import { RecordFeedbackUseCase } from "../application/use-cases/record-feedback/record-feedback";
import { RenameThreadUseCase } from "../application/use-cases/rename-thread/rename-thread";
import { UpdatePreferencesUseCase } from "../application/use-cases/update-preferences/update-preferences";
import { AssistantAccessGuard } from "./assistant-access.guard";

@Controller()
@UseGuards(InteractiveSessionGuard, AssistantAccessGuard)
export class AssistantController {
  private readonly logger = new Logger(AssistantController.name);

  constructor(
    private readonly listThreadsUseCase: ListThreadsUseCase,
    private readonly getThreadUseCase: GetThreadUseCase,
    private readonly renameThreadUseCase: RenameThreadUseCase,
    private readonly deleteThreadUseCase: DeleteThreadUseCase,
    private readonly recordFeedbackUseCase: RecordFeedbackUseCase,
    private readonly getPreferencesUseCase: GetPreferencesUseCase,
    private readonly updatePreferencesUseCase: UpdatePreferencesUseCase,
  ) {}

  @Implement(assistantContract.listThreads)
  listThreads(@Session() session: UserSession) {
    return implement(assistantContract.listThreads).handler(async ({ input }) => {
      const result = await this.listThreadsUseCase.execute(session.user.id, input);
      return result.isSuccess()
        ? result.value
        : throwOrpcFailure(result, this.logger, "listThreads");
    });
  }

  @Implement(assistantContract.getThread)
  getThread(@Session() session: UserSession) {
    return implement(assistantContract.getThread).handler(async ({ input }) => {
      const result = await this.getThreadUseCase.execute(input.id, session.user.id);
      return result.isSuccess() ? result.value : throwOrpcFailure(result, this.logger, "getThread");
    });
  }

  @Implement(assistantContract.renameThread)
  renameThread(@Session() session: UserSession) {
    return implement(assistantContract.renameThread).handler(async ({ input }) => {
      const result = await this.renameThreadUseCase.execute(input.id, session.user.id, input.title);
      return result.isSuccess()
        ? result.value
        : throwOrpcFailure(result, this.logger, "renameThread");
    });
  }

  @Implement(assistantContract.deleteThread)
  deleteThread(@Session() session: UserSession) {
    return implement(assistantContract.deleteThread).handler(async ({ input }) => {
      const result = await this.deleteThreadUseCase.execute(input.id, session.user.id);
      return result.isSuccess()
        ? result.value
        : throwOrpcFailure(result, this.logger, "deleteThread");
    });
  }

  @Implement(assistantContract.recordFeedback)
  recordFeedback(@Session() session: UserSession) {
    return implement(assistantContract.recordFeedback).handler(async ({ input }) => {
      const result = await this.recordFeedbackUseCase.execute(session.user.id, input);
      return result.isSuccess()
        ? result.value
        : throwOrpcFailure(result, this.logger, "recordFeedback");
    });
  }

  @Implement(assistantContract.getPreferences)
  getPreferences(@Session() session: UserSession) {
    return implement(assistantContract.getPreferences).handler(async () => {
      const result = await this.getPreferencesUseCase.execute(session.user.id);
      return result.isSuccess()
        ? result.value
        : throwOrpcFailure(result, this.logger, "getPreferences");
    });
  }

  @Implement(assistantContract.updatePreferences)
  updatePreferences(@Session() session: UserSession) {
    return implement(assistantContract.updatePreferences).handler(async ({ input }) => {
      const result = await this.updatePreferencesUseCase.execute(session.user.id, input);
      return result.isSuccess()
        ? result.value
        : throwOrpcFailure(result, this.logger, "updatePreferences");
    });
  }
}
