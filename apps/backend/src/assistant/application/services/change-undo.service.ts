import { Injectable } from "@nestjs/common";
import { z } from "zod";

import type { AssistantUndo } from "@repo/api/domains/assistant/assistant.schema";
import type { Transaction } from "@repo/database";

import { AuthorizationService } from "../../../authorization/authorization.service";
import { success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { addedDuring, linksOf, UNDO } from "../../core/change-rules";
import type { UndoWay } from "../../core/change-rules";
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
    const way = UNDO[operation];
    if (!way || !itemId || state !== "done") return success("cannot_undo");

    const may = async (type: typeof way.type, resourceId: string, action: "update" | "read") =>
      (await this.authorization.can(userId, { resourceType: type, resourceId, action })).allow;
    if (!(await may(way.type, itemId, "update"))) return success("no_access");
    if (way.kind === "remove_link") {
      const other = way.type === "protocol" ? "macro" : "protocol";
      for (const id of linksOf(way, itemId, input).others) {
        if (!(await may(other, id, "read"))) return success("no_access");
      }
    }

    const undone = await this.changes.undo({ ...change, itemId }, (tx, revisionAfter) =>
      this.putBack(tx, way, { ...change, itemId, revisionAfter }),
    );
    if (undone.isFailure() && undone.error.code === "REPOSITORY_DUPLICATE") {
      return success("name_taken");
    }
    await this.edited.forget(way.type, itemId);
    return undone;
  }

  private async putBack(
    tx: Transaction,
    way: UndoWay,
    change: StoredChange & { itemId: string },
  ): Promise<PutBack> {
    const { itemId, input, before, revisionAfter } = change;
    if (way.kind === "fields") {
      if (!before || !revisionAfter) return { refusal: "cannot_undo" };
      const item = { type: way.type, id: itemId };
      const revision = await this.edited.restore(tx, item, before, revisionAfter);
      return revision ? { revision } : { refusal: "changed_since" };
    }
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
