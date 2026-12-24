import { Controller, Logger, Req, UseGuards } from "@nestjs/common";
import { Implement } from "@orpc/nest";
import { implement } from "@orpc/server";
import { AuthService, Session } from "@thallesp/nestjs-better-auth";
import type { UserSession } from "@thallesp/nestjs-better-auth";
import { fromNodeHeaders } from "better-auth/node";
import type { Request } from "express";

import { assistantContract } from "@repo/api/domains/assistant/assistant.contract";

import { InteractiveSessionGuard } from "../../common/guards/interactive-session.guard";
import { throwOrpcFailure } from "../../common/utils/orpc-fp";
import { DeleteMemoryUseCase } from "../application/use-cases/delete-memory/delete-memory";
import { DeleteThreadUseCase } from "../application/use-cases/delete-thread/delete-thread";
import { GetPreferencesUseCase } from "../application/use-cases/get-preferences/get-preferences";
import { GetStatusUseCase } from "../application/use-cases/get-status/get-status";
import { GetThreadUseCase } from "../application/use-cases/get-thread/get-thread";
import { ListMemoriesUseCase } from "../application/use-cases/list-memories/list-memories";
import { ListThreadsUseCase } from "../application/use-cases/list-threads/list-threads";
import { RecordFeedbackUseCase } from "../application/use-cases/record-feedback/record-feedback";
import { RenameThreadUseCase } from "../application/use-cases/rename-thread/rename-thread";
import { SendQuestionUseCase } from "../application/use-cases/send-question/send-question";
import { StopTurnUseCase } from "../application/use-cases/stop-turn/stop-turn";
import { UpdatePreferencesUseCase } from "../application/use-cases/update-preferences/update-preferences";
import { WatchTurnUseCase } from "../application/use-cases/watch-turn/watch-turn";
import { AssistantAccessGuard } from "./assistant-access.guard";
import { AssistantOriginGuard } from "./assistant-origin.guard";

type ActiveSession = UserSession & { session: { activeOrganizationId?: string | null } };

@Controller()
@UseGuards(AssistantOriginGuard, InteractiveSessionGuard, AssistantAccessGuard)
export class AssistantController {
  private readonly logger = new Logger(AssistantController.name);

  constructor(
    private readonly listThreadsUseCase: ListThreadsUseCase,
    private readonly getThreadUseCase: GetThreadUseCase,
    private readonly renameThreadUseCase: RenameThreadUseCase,
    private readonly deleteThreadUseCase: DeleteThreadUseCase,
    private readonly sendQuestionUseCase: SendQuestionUseCase,
    private readonly watchTurnUseCase: WatchTurnUseCase,
    private readonly stopTurnUseCase: StopTurnUseCase,
    private readonly getStatusUseCase: GetStatusUseCase,
    private readonly recordFeedbackUseCase: RecordFeedbackUseCase,
    private readonly getPreferencesUseCase: GetPreferencesUseCase,
    private readonly updatePreferencesUseCase: UpdatePreferencesUseCase,
    private readonly listMemoriesUseCase: ListMemoriesUseCase,
    private readonly deleteMemoryUseCase: DeleteMemoryUseCase,
    private readonly authService: AuthService,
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

  @Implement(assistantContract.sendQuestion)
  sendQuestion(@Session() { user, session }: ActiveSession) {
    return implement(assistantContract.sendQuestion).handler(async ({ input }) => {
      const asker = {
        ...{ id: user.id, email: user.email, sessionId: session.id },
        organizationId: session.activeOrganizationId ?? null,
      };
      const result = await this.sendQuestionUseCase.execute(asker, input);
      return result.isSuccess()
        ? result.value
        : throwOrpcFailure(result, this.logger, "sendQuestion");
    });
  }

  @Implement(assistantContract.watchTurn)
  watchTurn(@Session() session: UserSession, @Req() request: Request) {
    const headers = fromNodeHeaders(request.headers);
    return implement(assistantContract.watchTurn).handler(async ({ input, signal }) => {
      const { id: threadId, turnId, after } = input;
      const isSignedIn = () => this.isSignedIn(headers, session.session.id);
      const result = await this.watchTurnUseCase.execute(
        {
          ...{ threadId, turnId, after, isSignedIn },
          userId: session.user.id,
          sessionId: session.session.id,
        },
        signal,
      );
      return result.isSuccess() ? result.value : throwOrpcFailure(result, this.logger, "watchTurn");
    });
  }

  @Implement(assistantContract.stopTurn)
  stopTurn(@Session() session: UserSession) {
    return implement(assistantContract.stopTurn).handler(async ({ input }) => {
      const result = await this.stopTurnUseCase.execute(input.id, input.turnId, session.user.id);
      return result.isSuccess() ? result.value : throwOrpcFailure(result, this.logger, "stopTurn");
    });
  }

  @Implement(assistantContract.getStatus)
  getStatus(@Session() session: UserSession) {
    return implement(assistantContract.getStatus).handler(async () => {
      const result = await this.getStatusUseCase.execute(session.user.id);
      return result.isSuccess() ? result.value : throwOrpcFailure(result, this.logger, "getStatus");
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

  @Implement(assistantContract.listMemories)
  listMemories(@Session() session: UserSession) {
    return implement(assistantContract.listMemories).handler(async () => {
      const result = await this.listMemoriesUseCase.execute(session.user.id);
      return result.isSuccess()
        ? result.value
        : throwOrpcFailure(result, this.logger, "listMemories");
    });
  }

  @Implement(assistantContract.deleteMemory)
  deleteMemory(@Session() session: UserSession) {
    return implement(assistantContract.deleteMemory).handler(async ({ input }) => {
      const result = await this.deleteMemoryUseCase.execute(session.user.id, input.id);
      return result.isSuccess()
        ? result.value
        : throwOrpcFailure(result, this.logger, "deleteMemory");
    });
  }

  @Implement(assistantContract.deleteAllMemories)
  deleteAllMemories(@Session() session: UserSession) {
    return implement(assistantContract.deleteAllMemories).handler(async () => {
      const result = await this.deleteMemoryUseCase.execute(session.user.id);
      return result.isSuccess()
        ? result.value
        : throwOrpcFailure(result, this.logger, "deleteAllMemories");
    });
  }

  private async isSignedIn(headers: Headers, sessionId: string): Promise<boolean> {
    const current = await this.authService.api.getSession({
      headers,
      query: { disableCookieCache: true, disableRefresh: true },
    });
    return current?.session.id === sessionId;
  }
}
