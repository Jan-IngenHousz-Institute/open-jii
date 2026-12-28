import { Injectable } from "@nestjs/common";
import { z } from "zod";

import type { AssistantUndo } from "@repo/api/domains/assistant/assistant.schema";
import type { ResourceAction } from "@repo/auth/access";
import type { ResourceType, Transaction } from "@repo/database";

import { AuthorizationService } from "../../../authorization/authorization.service";
import { success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { addedDuring, linksOf } from "../../core/change-rules";
import type { LinkWay } from "../../core/change-rules";
import { AssistantChangeRepository } from "../../core/repositories/assistant-change.repository";
import type { PutBack, StoredChange } from "../../core/repositories/assistant-change.repository";
import { AssistantItemRepository } from "../../core/repositories/assistant-item.repository";
import { ChangeRoutesService } from "./change-routes.service";
import { EditedItemsService } from "./edited-items.service";

type Refusal = AssistantUndo["refusal"];

const zRemovedLink = z.object({ addedAt: z.string() });

/** Puts an item back as it was before a change, unless somebody edited it since. */
@Injectable()
export class ChangeUndoService {
  constructor(
    private readonly authorization: AuthorizationService,
    private readonly changes: AssistantChangeRepository,
    private readonly items: AssistantItemRepository,
    private readonly edited: EditedItemsService,
    private readonly routes: ChangeRoutesService,
  ) {}

  /** Why the change stays, or null once it is undone, also when it was before. */
  async undo(change: StoredChange): Promise<Result<Refusal>> {
    const { operation, state, itemId, userId, input } = change;
    if (state === "undone") return success(null);
    if (this.routes.makes(operation)) return success("new_item");
    const way = this.routes.undoWay(operation);
    const target = this.routes.itemIn(operation, input);
    if (!way || !target || !itemId || state !== "done") return success("cannot_undo");

    const may = async (resourceType: ResourceType, resourceId: string, action: ResourceAction) =>
      (await this.authorization.can(userId, { resourceType, resourceId, action })).allow;
    const { item, action } = target;
    if (!(await may(item.type, item.id, action))) return success("no_access");
    if (way.kind === "remove_link") {
      const other = way.type === "protocol" ? "macro" : "protocol";
      for (const id of linksOf(way, itemId, input).others) {
        if (!(await may(other, id, "read"))) return success("no_access");
      }
    }

    const undone = await this.changes.undo({ ...change, itemId }, (tx, revisionAfter) =>
      way.kind === "fields"
        ? this.edited.putBack(tx, { ...change, revisionAfter })
        : this.putBackLinks(tx, way, { ...change, itemId }),
    );
    if (undone.isFailure() && undone.error.code === "REPOSITORY_DUPLICATE") {
      return success("name_taken");
    }
    await this.edited.forget(change);
    return undone;
  }

  private async putBackLinks(
    tx: Transaction,
    way: LinkWay,
    change: StoredChange & { itemId: string },
  ): Promise<PutBack> {
    const { itemId, input, before } = change;
    const links = linksOf(way, itemId, input);
    if (way.kind === "remove_link") {
      await this.items.link(tx, links, zRemovedLink.parse(before).addedAt);
      return {};
    }
    const during = addedDuring(change);
    if (!during) return { refusal: "cannot_undo" };
    return (await this.items.unlink(tx, links, during)) ? {} : { refusal: "changed_since" };
  }
}
