import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { zFetchItemType } from "@repo/api/domains/search/fetch.tools.schema";

import { AuthorizationService } from "../../../authorization/authorization.service";
import type { AssistantCaller } from "../../../common/modules/mcp/services/auth/session-authority";
import { AssistantAccessEnded } from "../../../common/modules/mcp/services/auth/session-authority";
import { AssistantOperations } from "../../../common/modules/mcp/services/dispatch/assistant-operations";
import type { AssistantToolName } from "../../../common/modules/mcp/services/dispatch/assistant-operations";
import { OperationGuidance } from "../../../common/modules/mcp/services/dispatch/operation-guidance";
import { unwrap } from "../../../common/utils/fp-utils";
import { linksOf } from "../../core/change-rules";
import type { LinkWay } from "../../core/change-rules";
import { AssistantChangeRepository } from "../../core/repositories/assistant-change.repository";
import type { NewChange } from "../../core/repositories/assistant-change.repository";
import { AssistantItemRepository } from "../../core/repositories/assistant-item.repository";
import type { FoundItem } from "../../core/repositories/assistant-item.repository";
import { SeenItems, unseenFields } from "../../core/seen-items";
import type { ChangeStop, PlannedChange } from "./change-check.service";
import { ChangeRoutesService } from "./change-routes.service";
import { ChangeSenderService } from "./change-sender.service";
import { EditedItemsService } from "./edited-items.service";

type Fields = Record<string, unknown>;

export interface ChangesOf {
  caller: AssistantCaller;
  threadId: string;
  turnId: string;
  signal: AbortSignal;
  /**
   * Stores the change with its place in the answer, and ends the `earlier` card for the same one.
   * Gives it as stored, because it can have to wait. Null once the answer is over or that card is
   * decided.
   */
  store: (change: NewChange, earlier: string | null) => Promise<NewChange | null>;
  /** Why the change waits for a yes although none is needed. Null when the researcher asked for it. */
  stop: (change: PlannedChange) => Promise<ChangeStop | null>;
}

/** What the model reads about a change. Never the values themselves, which it has written. */
export interface ChangeReport {
  change: "saved" | "saved_in_part" | "waiting" | "unknown";
  item?: { id: string; title: string | null };
  revision?: string;
  message?: string;
}

/** Postgres refuses a null character and half of a character in JSON. */
const zStorableText = z.string().refine((text) => !text.includes("\0") && text.isWellFormed());
const zStorable: z.ZodType = z.lazy(() =>
  z.union([
    zStorableText,
    z.number(),
    z.boolean(),
    z.null(),
    z.array(zStorable),
    z.record(zStorableText, zStorable),
  ]),
);

/** Refusals the model can act on, or tell the researcher about. */
const refuse = (status: 400 | 403 | 409, message: string) => new OperationGuidance(status, message);
const NO_ACCESS = "The researcher cannot make this change, or the item is not there.";

@Injectable()
export class AnswerChangesService {
  constructor(
    private readonly operations: AssistantOperations,
    private readonly authorization: AuthorizationService,
    private readonly changes: AssistantChangeRepository,
    private readonly items: AssistantItemRepository,
    private readonly edited: EditedItemsService,
    private readonly routes: ChangeRoutesService,
    private readonly sender: ChangeSenderService,
  ) {}

  forAnswer(answer: ChangesOf): AnswerChanges {
    const { operations, authorization, changes, items, edited, routes, sender } = this;
    const services = { operations, authorization, changes, items, edited, routes, sender };
    return new AnswerChanges(services, answer);
  }
}

interface Services {
  operations: AssistantOperations;
  authorization: AuthorizationService;
  changes: AssistantChangeRepository;
  items: AssistantItemRepository;
  edited: EditedItemsService;
  routes: ChangeRoutesService;
  sender: ChangeSenderService;
}

/** A change that passed every check and is not recorded yet. */
type Draft = Omit<
  NewChange,
  "id" | "turnId" | "call" | "state" | "inputDigest" | "stopReason" | "stopSentence"
>;

/** What one answer read and changes. */
export class AnswerChanges {
  private readonly seen = new SeenItems();
  private calls = 0;
  private current: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly services: Services,
    private readonly answer: ChangesOf,
  ) {}

  /** Resolves once no change of this answer is being sent any more. */
  async idle(): Promise<void> {
    await this.current;
  }

  /** Call it before the model gets a result, with the result as the model gets it. */
  noteRead(tool: AssistantToolName, input: unknown, result: unknown): void {
    this.seen.add(tool, input, result);
  }

  /** Makes the change, or proposes it. Throws a refusal whose message is safe to show the model. */
  make(name: string, input: Fields): Promise<ChangeReport> {
    const made = this.run(name, input, ++this.calls);
    this.current = Promise.allSettled([this.current, made]);
    return made;
  }

  private async run(name: string, asked: Fields, call: number): Promise<ChangeReport> {
    const { operations, changes, routes, sender } = this.services;
    const { caller, threadId, turnId } = this.answer;
    const own = { threadId, turnId, userId: caller.userId };
    if (!zStorable.safeParse(asked).success) {
      throw refuse(400, "The input holds a character that cannot be saved. Leave it out.");
    }
    const full = routes.withDefaults(name, routes.withEncodedCode(name, asked));
    const { input, inputDigest } = await operations.checkChange(caller, { name, input: full });
    const isAuto = await caller.changesWithoutAsking();
    const same = unwrap(await changes.same(own, name, inputDigest));
    const card = same?.state === "waiting" ? same : null;
    const isEarlier = same !== null && same.turnId !== turnId;
    // An edit that is done can be asked for again. Two new items from one answer with the same
    // content are a mistake, not a wish. Once no yes is needed, a card that waits is no answer, but
    // a click on it during this answer is. One that the check stopped is not checked twice, because
    // the researcher wrote nothing since.
    const isStopped = card?.turnId === turnId && card.stopReason !== null;
    const isRepeat = card
      ? !isAuto || isStopped
      : isEarlier || same?.state === "running" || same?.state === "unknown" || routes.isNew(name);
    if (same && isRepeat) return report(same, { isEarlier });

    const draft = await this.prepare(name, input);
    const stop = isAuto ? await this.answer.stop({ ...draft, inputDigest }) : null;
    const planned: NewChange = {
      ...{ ...draft, id: randomUUID(), turnId, call, inputDigest },
      ...{ state: isAuto && !stop ? "running" : "waiting", ...stop },
    };
    const change = await this.answer.store(planned, card?.id ?? null);
    if (!change) {
      const stored = unwrap(await changes.ofCall(own, call));
      if (stored) return report(stored);
      throw refuse(
        409,
        card
          ? "The researcher has just decided about this change on its card. Nothing was sent again."
          : "The answer is over. Nothing was sent.",
      );
    }
    if (change.state === "waiting") return report(change);

    const sent = await sender.send(change, caller);
    if (sent.error instanceof AssistantAccessEnded) throw sent.error;
    if (sent.state === "failed") throw sent.error;
    const { itemId, revision } = sent;
    if (itemId && revision) {
      const edited = change.revisionBefore ?? undefined;
      this.seen.save(itemId, revision, asked, edited);
    }
    return report({ ...change, ...sent, revisionAfter: revision });
  }

  /** Checks access, revision and what the model has read, before anything is recorded. */
  private async prepare(operation: string, input: Fields): Promise<Draft> {
    const { items, authorization, routes } = this.services;
    const target = routes.itemIn(operation, input);
    if (!target) {
      const itemTitle = routes.makes(operation) ? z.string().safeParse(input.name).data : null;
      return { operation, input, itemTitle, before: await this.checkCurrent(operation, input) };
    }
    const { item, action } = target;
    const asked = { resourceType: item.type, resourceId: item.id, action };
    const { userId } = this.answer.caller;
    if (!(await authorization.can(userId, asked)).allow) throw refuse(403, NO_ACCESS);
    const found = unwrap(await items.find(target));
    if (!found) throw refuse(403, NO_ACCESS);
    const { type: itemType, id: itemId, name: itemTitle, revision: revisionBefore } = found;

    const given = this.seen.at(itemId, input.expectedRevision);
    if (routes.takesRevision(operation)) this.checkRevision(operation, input, given, found);
    const way = routes.undoWay(operation);
    const before = !way
      ? await this.checkCurrent(operation, input)
      : way.kind === "fields"
        ? await this.valuesBefore(operation, input, found, given)
        : await this.checkLinks(way, itemId, input);
    return { operation, input, itemType, itemId, itemTitle, revisionBefore, before };
  }

  /** An edit goes out with the revision the model was given in this answer. */
  private checkRevision(
    operation: string,
    input: Fields,
    given: Fields | null,
    { revision }: FoundItem,
  ): void {
    if (!given) {
      const read = this.services.routes.currentRead(operation, input)?.call.name;
      throw refuse(
        400,
        `${read ? `Read it with ${read}` : "Read the item with fetch"} first, in this answer, and give the revision from there as expectedRevision.`,
      );
    }
    if (input.expectedRevision !== revision) {
      throw refuse(
        409,
        `stale_source: This item changed after you read it, and its revision is ${revision} now. Read it again and make the edit on what it says now.`,
      );
    }
  }

  /** The values an undo writes back. The model has to have been given each of them whole. */
  private async valuesBefore(
    operation: string,
    input: Fields,
    { type: itemType, id: itemId }: FoundItem,
    given: Fields | null,
  ): Promise<Fields> {
    const { edited, operations, routes } = this.services;
    const { caller, signal } = this.answer;
    const names = Object.keys(routes.shownFields(operation, input));
    const read = routes.currentRead(operation, input);
    if (read) {
      const { result } = await operations.call(caller, read.call, signal);
      const now = read.valuesIn(routes.plainResult(read.call.name, result));
      const unseen = unseenFields(names, given && read.valuesIn(given), now);
      if (unseen.length > 0) {
        const { success: hasParts } = zFetchItemType.safeParse(itemType);
        const how = hasParts ? ", or with fetch and every part of its content up to there," : "";
        throw unread(unseen, `Read it with ${read.call.name}${how}`);
      }
    }
    const before = unwrap(await edited.find({ itemType, itemId }, names));
    if (!before) {
      throw refuse(
        409,
        "The current value cannot be put back exactly after an edit here. The researcher can edit it on the item's own page.",
      );
    }
    return before;
  }

  /** The same check for all other edits. What was read also has to be what is there now. */
  private async checkCurrent(operation: string, input: Fields): Promise<Fields | null> {
    const read = this.services.routes.currentRead(operation, input);
    if (!read) return null;
    const { caller, signal } = this.answer;
    const { result } = await this.services.operations.call(caller, read.call, signal);
    const now = read.valuesIn(result);
    const seen = this.seen.read(read.call.name, read.call.input);
    const given = seen === undefined ? null : read.valuesIn(seen);
    const unseen = unseenFields(read.replaced, given, now);
    if (unseen.length > 0) throw unread(unseen, `Read it with ${read.call.name}`);
    return now;
  }

  /** An undo removes exactly the links that were added, or adds the one that was removed. */
  private async checkLinks(way: LinkWay, id: string, input: Fields): Promise<Fields | null> {
    const links = linksOf(way, id, input);
    const { userId } = this.answer.caller;
    // First, so that no answer tells what an item they cannot see is linked to.
    for (const resourceId of links.others) {
      const resourceType = way.type === "protocol" ? "macro" : "protocol";
      const asked = { resourceType, resourceId, action: "read" } as const;
      if (!(await this.services.authorization.can(userId, asked)).allow) {
        throw refuse(403, NO_ACCESS);
      }
    }
    const linked = unwrap(await this.services.items.linked(links));
    if (way.kind === "remove_link") {
      if (linked.length === 0) throw refuse(409, "These are not linked.");
      return { addedAt: linked[0].addedAt };
    }
    if (linked.length > 0) {
      const known = linked.map((link) => link.id).join(", ");
      throw refuse(409, `Already linked: ${known}. Leave these out.`);
    }
    return null;
  }
}

const unread = (names: string[], how: string) =>
  refuse(
    409,
    `You did not get the whole current value of ${names.join(", ")}, and this change replaces it. ${how} first.`,
  );

function report(
  {
    state,
    itemId,
    itemTitle,
    revisionAfter,
    stopReason,
  }: Pick<NewChange, "state" | "itemId" | "itemTitle" | "revisionAfter" | "stopReason">,
  { isEarlier = false } = {},
): ChangeReport {
  const item = itemId ? { item: { id: itemId, title: itemTitle ?? null } } : {};
  switch (state) {
    case "done":
      return { change: "saved", ...item, ...(revisionAfter && { revision: revisionAfter }) };
    case "partial":
      return { change: "saved_in_part", ...item, message: "The researcher sees which part." };
    case "waiting":
      return {
        ...{ change: "waiting", ...item },
        message: isEarlier
          ? "Nothing was changed yet. This change already waits for the researcher on an earlier answer of this chat. Tell them to decide about it there. Do not say that it is done, and do not ask for it again."
          : `Nothing was changed yet. ${stopReason ? "openJII did not make it straight away, because it could not see for sure that the researcher asked for exactly this. " : ""}The researcher now sees this change and decides about it. Do not say that it is done, and do not ask for it again.`,
      };
    default:
      return {
        ...{ change: "unknown", ...item },
        message:
          "Nobody can say whether this was saved. Do not repeat it. Tell the researcher to look at the item.",
      };
  }
}
