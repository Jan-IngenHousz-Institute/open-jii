import { Injectable } from "@nestjs/common";

import type { FlagUser } from "@repo/analytics";
import type { AssistantChange } from "@repo/api/domains/assistant/assistant.schema";
import { agentWritesEnabled } from "@repo/auth/mcp";

import { AssistantAccessEnded } from "../../../../common/modules/mcp/services/auth/session-authority";
import { AssistantOperations } from "../../../../common/modules/mcp/services/dispatch/assistant-operations";
import { AppError, failure, tryCatch } from "../../../../common/utils/fp-utils";
import type { Result } from "../../../../common/utils/fp-utils";
import { accessEnded } from "../../../core/access-ended";
import { changeClosed, changeNotFound } from "../../../core/change-not-found";
import {
  AssistantChangeRepository,
  stateNow,
} from "../../../core/repositories/assistant-change.repository";
import type { OwnChange } from "../../../core/repositories/assistant-change.repository";
import { AssistantCallersService } from "../../services/assistant-callers.service";
import { ChangeSenderService } from "../../services/change-sender.service";
import { GetChangeUseCase } from "../get-change/get-change";

/** Sends a proposal the researcher said yes to, once however often they click. */
@Injectable()
export class ApplyChangeUseCase {
  constructor(
    private readonly changes: AssistantChangeRepository,
    private readonly operations: AssistantOperations,
    private readonly callers: AssistantCallersService,
    private readonly sender: ChangeSenderService,
    private readonly getChange: GetChangeUseCase,
  ) {}

  async execute(
    researcher: FlagUser,
    asked: Omit<OwnChange, "userId">,
    inputDigest: string,
  ): Promise<Result<AssistantChange>> {
    const own = { ...asked, userId: researcher.id };
    const found = await this.changes.find(own);
    if (found.isFailure()) return found;
    const change = found.value;
    if (!change) return failure(changeNotFound());
    const { state } = stateNow(change);
    if (change.inputDigest !== inputDigest || state === "rejected" || state === "expired") {
      return failure(changeClosed());
    }
    if (state !== "waiting") return this.getChange.execute(own);

    const caller = this.callers.forClick(researcher);
    // Checked before the claim, so the proposal stays when it cannot be sent at all.
    if (!agentWritesEnabled) return failure(AppError.forbidden("Changes are turned off"));
    const access = await tryCatch(async () => {
      try {
        await this.operations.requireAccess(caller);
      } catch (error) {
        throw error instanceof AssistantAccessEnded ? accessEnded(error) : error;
      }
    });
    if (access.isFailure()) return access;

    const claimed = await this.changes.claim(own, inputDigest);
    if (claimed.isFailure()) return claimed;
    if (claimed.value) await this.sender.send(change, caller, { isApproved: true });
    const now = await this.getChange.execute(own);
    // A no, or an edit of the item, can have been first.
    const isClosed = now.isSuccess() && ["rejected", "expired"].includes(now.value.state);
    return isClosed && !claimed.value ? failure(changeClosed()) : now;
  }
}
