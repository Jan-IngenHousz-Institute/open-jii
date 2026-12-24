import { Injectable } from "@nestjs/common";
import { z } from "zod";

import { zAssistantItemType } from "@repo/api/domains/assistant/assistant.schema";
import type { AssistantChange } from "@repo/api/domains/assistant/assistant.schema";
import { experimentPath } from "@repo/api/domains/experiment/experiment-path";
import { zJsonValue } from "@repo/api/domains/protocol/protocol.schema";
import { searchResultPath } from "@repo/api/domains/search/search-result-path";

import { AuthorizationService } from "../../../authorization/authorization.service";
import { tryCatch, unwrap } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { addedDuring, linksOf } from "../../core/change-rules";
import { PROPOSAL_HOURS, stateNow } from "../../core/repositories/assistant-change.repository";
import type { StoredChange } from "../../core/repositories/assistant-change.repository";
import { AssistantItemRepository } from "../../core/repositories/assistant-item.repository";
import { ChangeRoutesService, OWNER } from "./change-routes.service";
import { EditedItemsService } from "./edited-items.service";

const zId = z.guid();

export type ChangeContent = Pick<StoredChange, "operation" | "input" | "userId"> &
  Partial<Pick<StoredChange, "before">>;

/** A change as the card in the panel shows it. */
@Injectable()
export class ChangeViewService {
  constructor(
    private readonly items: AssistantItemRepository,
    private readonly authorization: AuthorizationService,
    private readonly routes: ChangeRoutesService,
    private readonly edited: EditedItemsService,
  ) {}

  show(change: StoredChange): Promise<Result<AssistantChange>> {
    return tryCatch(async () => {
      const { id, turnId, operation, inputDigest, createdAt } = change;
      const { state, problem } = stateNow(change);
      const { stopReason: reason, stopSentence: sentence } = change;
      const { description, fields, names } = await this.contentOf(change);
      // For the researcher only, because the check of a change reads what is sent.
      const isPersonal = this.routes.isForPersonalWorkspace(operation, change.input);
      const expiresAt = new Date(createdAt.getTime() + PROPOSAL_HOURS * 60 * 60 * 1000);
      return {
        ...{ id, turnId, operation, state, problem, inputDigest },
        kind: this.routes.kindOf(operation),
        stopped: reason && { reason, sentence },
        item: await this.itemOf(change),
        ...{ description, names },
        fields: isPersonal ? [...fields, { name: OWNER, after: null }] : fields,
        expiresAt: state === "waiting" ? expiresAt.toISOString() : null,
        publicAt: await this.publicAt(change),
        undo: await this.undoOf(change),
        createdAt: createdAt.toISOString(),
        finishedAt: change.finishedAt?.toISOString() ?? null,
      };
    });
  }

  /** What the change does, in the words of the card. */
  async contentOf(
    change: ChangeContent,
  ): Promise<Pick<AssistantChange, "description" | "fields" | "names">> {
    return {
      description: this.routes.describe(change.operation),
      fields: this.fieldsOf(change),
      names: await this.namesOf(change),
    };
  }

  private async itemOf(change: StoredChange): Promise<AssistantChange["item"]> {
    const { operation, input, itemId, itemTitle, userId } = change;
    const type = zAssistantItemType.safeParse(change.itemType).data;
    if (!type || !itemId) return null;
    // Only what is in an experiment has it in its path.
    const experimentId = this.routes.itemIn(operation, input)?.item.id ?? itemId;
    const title = itemTitle ?? "";
    switch (type) {
      case "experiment":
      case "flow": {
        const isArchived = unwrap(await this.items.isArchived(experimentId, userId));
        return { type, title, experiment: null, path: experimentPath(experimentId, isArchived) };
      }
      case "device_group":
        return { type, title, experiment: null, path: `/platform/devices/groups/${itemId}` };
      default: {
        const parent = { type: "experiment", id: experimentId, title: "" } as const;
        const path = searchResultPath({ type, id: itemId, parent });
        if (!path) return null;
        const isPart = experimentId !== itemId;
        const names = isPart ? unwrap(await this.items.namesOf([experimentId], userId)) : {};
        return { type, title, experiment: names[experimentId] ?? null, path };
      }
    }
  }

  private fieldsOf({ operation, input, before }: ChangeContent): AssistantChange["fields"] {
    const now = this.routes.withPlainCode(operation, this.routes.shownFields(operation, input));
    const old = this.routes.withPlainCode(operation, before ?? {});
    return Object.entries(now).map(([name, after]) => ({
      name,
      ...(name in old && { before: zJsonValue.parse(old[name]) }),
      after: zJsonValue.parse(after),
    }));
  }

  /** When a new private experiment opens to everyone by itself. */
  private async publicAt({
    operation,
    input,
    itemId,
    state,
    userId,
  }: StoredChange): Promise<string | null> {
    if (this.routes.makes(operation) !== "experiment" || input.visibility !== "private") {
      return null;
    }
    if (!itemId && state !== "waiting") return null;
    const chosen = itemId ? undefined : z.iso.datetime().safeParse(input.embargoUntil).data;
    return chosen ?? unwrap(await this.items.opensAt(itemId, userId))?.toISOString() ?? null;
  }

  /** Whoever lost access since then sees no names any more, only what the item was called. */
  private async namesOf({
    operation,
    input,
    userId,
  }: ChangeContent): Promise<Record<string, string>> {
    const ids = idsIn(this.routes.shownFields(operation, input));
    const names = unwrap(await this.items.namesOf(ids, userId));
    for (const { id, name, item } of unwrap(await this.items.sharingNamesOf(ids, userId))) {
      const asked = { resourceType: item.type, resourceId: item.id, action: "share" } as const;
      if ((await this.authorization.can(userId, asked)).allow) names[id] = name;
    }
    return names;
  }

  private async undoOf(change: StoredChange): Promise<AssistantChange["undo"]> {
    const { operation, state, itemId, input, currentRevision } = change;
    if (state !== "done") return "never";
    if (this.routes.makes(operation)) return "new_item";
    const way = this.routes.undoWay(operation);
    if (!way) return "never";
    // Without a revision it is gone, or they cannot see it any more.
    if (!itemId || !currentRevision) return "no_access";
    if (way.kind === "remove_link") return "available";
    if (way.kind === "fields") {
      const refusal = unwrap(await this.edited.refusalOf(change));
      if (!refusal) return "available";
      return refusal === "changed_since" ? refusal : "never";
    }
    const during = addedDuring(change);
    if (!during) return "never";
    const linked = unwrap(await this.items.linked(linksOf(way, itemId, input), during));
    return linked.every(({ isRecent }) => isRecent) ? "available" : "changed_since";
  }
}

function idsIn(value: unknown): string[] {
  if (typeof value === "string") return zId.safeParse(value).success ? [value] : [];
  if (typeof value !== "object" || value === null) return [];
  return [...new Set(Object.values(value).flatMap(idsIn))];
}
