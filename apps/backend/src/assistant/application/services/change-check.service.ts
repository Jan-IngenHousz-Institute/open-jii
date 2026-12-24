import { Inject, Injectable, Logger } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import type { AssistantStopReason } from "@repo/api/domains/assistant/assistant.schema";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { unwrap } from "../../../common/utils/fp-utils";
import {
  CHECK_EFFORT,
  CHECK_INSTRUCTIONS,
  CHECK_MODEL,
  checkInput,
  isAskedFor,
  zCheckAnswer,
} from "../../core/change-check";
import type { Asked, Planned, Recorded } from "../../core/change-check";
import { ANSWER_MODEL, AnswerModelError } from "../../core/ports/answer-model.port";
import type { AnswerModel, DecisionRequest } from "../../core/ports/answer-model.port";
import {
  AssistantChangeRepository,
  stateNow,
} from "../../core/repositories/assistant-change.repository";
import type { ChangeSummary, NewChange } from "../../core/repositories/assistant-change.repository";
import { AssistantItemRepository } from "../../core/repositories/assistant-item.repository";
import { AssistantTurnRepository } from "../../core/repositories/assistant-turn.repository";
import type { OwnTurn } from "../../core/repositories/assistant-turn.repository";
import { ChangeRoutesService } from "./change-routes.service";
import { ChangeViewService } from "./change-view.service";

// Measured: 99 of 100 checks take less than 4 seconds.
export const CHECK_LIMIT_MS = 6_000;
const SENTENCE_MAX_LENGTH = 300;
/** Older records are named without their values. */
const RECORDS_WITH_VALUES = 20;

const CHECK_SCHEMA = z.toJSONSchema(zCheckAnswer);

/** A change that would be sent now. */
export type PlannedChange = Pick<
  NewChange,
  "operation" | "input" | "inputDigest" | "itemType" | "itemId" | "itemTitle" | "before"
>;

export interface ChangeStop {
  stopReason: AssistantStopReason;
  stopSentence: string | null;
}

export interface CheckedAnswer
  extends OwnTurn,
    Pick<DecisionRequest, "organizationId" | "signal" | "onUsage"> {
  /** Says no as well once the `limit` is over. */
  confirmSend: (characters: number, limit: AbortSignal) => Promise<boolean>;
}

/** Whether the researcher asked for a change that nobody will be asked about. */
@Injectable()
export class ChangeCheckService {
  private readonly logger = new Logger(ChangeCheckService.name);

  constructor(
    private readonly turns: AssistantTurnRepository,
    private readonly changes: AssistantChangeRepository,
    private readonly items: AssistantItemRepository,
    private readonly routes: ChangeRoutesService,
    private readonly view: ChangeViewService,
    @Inject(ANSWER_MODEL) private readonly model: AnswerModel,
  ) {}

  /** Null when they asked for exactly this. Whatever goes wrong here stops the change. */
  async stop(change: PlannedChange, answer: CheckedAnswer): Promise<ChangeStop | null> {
    const limit = AbortSignal.any([answer.signal, AbortSignal.timeout(CHECK_LIMIT_MS)]);
    const over = Promise.withResolvers<never>();
    limit.addEventListener("abort", () => over.reject(new Error("Aborted")), { once: true });
    try {
      // Not every step can be ended, so none of them is waited for any longer.
      return await Promise.race([over.promise, this.check(change, answer, limit)]);
    } catch (error) {
      this.logger.warn({
        msg: "Could not check a change",
        errorCode: ErrorCodes.ASSISTANT_CHANGE_NOT_CHECKED,
        turnId: answer.turnId,
        operation: change.operation,
        status: error instanceof AnswerModelError ? error.status : null,
        // Its message can hold what was sent.
        error: error instanceof Error ? error.name : typeof error,
      });
      return { stopReason: "unchecked", stopSentence: null };
    }
  }

  private async check(
    change: PlannedChange,
    answer: CheckedAnswer,
    limit: AbortSignal,
  ): Promise<ChangeStop | null> {
    const asked = await this.askedIn(answer, change);
    const records = await this.recordsIn(answer, change);
    const input = checkInput(asked, records, await this.planned(answer, change));
    if (!input) return { stopReason: "unchecked", stopSentence: null };

    limit.throwIfAborted();
    const { turnId, userId, organizationId, confirmSend, onUsage } = answer;
    const decision = await this.model.decide({
      ...{ turnId, userId, organizationId, onUsage, signal: limit },
      ...{ model: CHECK_MODEL, effort: CHECK_EFFORT },
      ...{ instructions: CHECK_INSTRUCTIONS, input, schema: CHECK_SCHEMA },
      confirmSend: (characters) => confirmSend(characters, limit),
    });
    const found = zCheckAnswer.parse(decision);
    if (isAskedFor(found, asked, records)) return null;
    return {
      stopReason: found.problem === "none" ? "not_asked" : found.problem,
      stopSentence: storable(found.sentence),
    };
  }

  private async askedIn(
    answer: OwnTurn,
    { operation, input, itemId }: PlannedChange,
  ): Promise<Asked[]> {
    const experimentId = this.routes.itemIn(operation, input)?.item.id;
    const openPage = (pageId: string) => {
      if (pageId === itemId) return "the item of this change";
      return pageId === experimentId ? "the experiment this item is in" : "another item";
    };
    return unwrap(await this.turns.questions(answer)).map(({ question, pageId, createdAt }) => ({
      ...{ text: question, at: createdAt, openPage: pageId === null ? null : openPage(pageId) },
    }));
  }

  private async recordsIn(answer: OwnTurn, change: PlannedChange): Promise<Recorded[]> {
    const { operation, inputDigest } = change;
    const found = unwrap(await this.changes.inThread(answer, change));
    return Promise.all(
      found.map(async ({ isSame, shortInput, ...record }, index) => {
        const { state } = stateNow(record);
        const hasValues = shortInput && index >= found.length - RECORDS_WITH_VALUES;
        return {
          ...{ operation: this.routes.describe(record.operation), state, item: record.itemTitle },
          at: record.finishedAt ?? record.startedAt ?? record.createdAt,
          isThisChange: record.operation === operation && record.inputDigest === inputDigest,
          usesUp: this.usesUp(record, state, isSame, change),
          ...(hasValues && (await this.valuesOf(record.operation, shortInput, answer, change))),
        };
      }),
    );
  }

  private async valuesOf(
    operation: string,
    input: PlannedChange["input"],
    { userId }: OwnTurn,
    change: PlannedChange,
  ): Promise<Pick<Recorded, "fields" | "names" | "texts">> {
    const wordless = this.routes.wordlessFields(operation, input);
    const { fields, names } = await this.view.contentOf({ operation, input: wordless, userId });
    const texts = Object.entries(this.routes.shownFields(operation, input))
      .filter(([name]) => !(name in wordless))
      .map(([name, value]) => ({ name, isSame: isDeepStrictEqual(value, change.input[name]) }));
    return { fields, names, texts };
  }

  /** Whether the record ends every request for the change that was made before it. */
  private usesUp(
    record: Pick<ChangeSummary, "operation" | "itemId" | "stopReason">,
    state: ChangeSummary["state"],
    isSame: boolean,
    { operation, itemId }: PlannedChange,
  ): boolean {
    switch (state) {
      case "failed":
        return false;
      case "rejected":
      case "undone": {
        // Two new items are never the same one, also when they go into the same experiment.
        const isSameItem = itemId && record.itemId === itemId && !this.routes.isNew(operation);
        return isSame || (record.operation === operation && Boolean(isSameItem));
      }
      case "waiting":
      case "expired":
        // In ask mode a change that was asked for waits as well.
        return isSame && record.stopReason !== null;
      default:
        return isSame;
    }
  }

  private async planned({ userId }: OwnTurn, change: PlannedChange): Promise<Planned> {
    const { operation, input, itemType, itemId, itemTitle, before = null } = change;
    const { description, fields, names } = await this.view.contentOf({
      ...{ operation, input, before, userId },
    });
    const experimentId = this.routes.itemIn(operation, input)?.item.id;
    const isPart = experimentId !== undefined && experimentId !== itemId;
    const experiment = isPart
      ? unwrap(await this.items.namesOf([experimentId], userId))[experimentId]
      : undefined;
    return {
      ...{ operation: description, fields, names, isNew: this.routes.isNew(operation) },
      item: itemType ? { type: itemType, name: itemTitle ?? "", experiment } : null,
    };
  }
}

/** Postgres stores no null character, and no half of one. */
const storable = (sentence: string) =>
  sentence.replaceAll("\0", "").trim().slice(0, SENTENCE_MAX_LENGTH).toWellFormed() || null;
