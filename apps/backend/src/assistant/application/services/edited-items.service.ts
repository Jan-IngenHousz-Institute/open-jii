import { Inject, Injectable } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";

import { and, eq, experiments, getTableColumns, sql } from "@repo/database";
import type { AnyColumn, DatabaseInstance, DbOrTx, Transaction } from "@repo/database";

import { tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import { MacroRepository } from "../../../macros/core/repositories/macro.repository";
import type { PutBack, StoredChange } from "../../core/repositories/assistant-change.repository";
import { editedTable } from "../../core/repositories/assistant-item.repository";

type Values = Record<string, unknown>;
type Columns = Partial<Record<string, AnyColumn>>;

type EditedItem = Pick<StoredChange, "itemType" | "itemId">;
type SavedEdit = EditedItem & Pick<StoredChange, "input" | "before" | "revisionAfter">;

/** What an undo writes, and whether the item is still as the edit left it. */
type Plan = { refusal: NonNullable<PutBack["refusal"]> } | { values: Values; isLatest: boolean };

/** The input of an edit names the columns, apart from that of a flow. */
const columnsIn = (itemType: string, values: Values): Values =>
  itemType === "flow" ? { graph: values } : values;
const inputIn = (itemType: string, row: Values): Values =>
  itemType === "flow" ? { ...(row.graph as object) } : row;

/**
 * Whether a field means the same whatever the others hold. The rest of an item is one piece, such
 * as the type of a chart and its settings, or a macro and its language.
 */
const standsAlone = (itemType: string, name: string) =>
  itemType === "experiment" || name === "name" || name === "description";

/** Reads what an edit replaces, and puts it back. */
@Injectable()
export class EditedItemsService {
  constructor(
    @Inject("DATABASE") private readonly database: DatabaseInstance,
    private readonly macros: MacroRepository,
  ) {}

  /**
   * The values of these input fields exactly as they are stored. Null when one cannot be put back
   * like that: no JSON column takes a null, and a number with more digits than this process can
   * hold was rounded when it was read, for the model as well.
   */
  find({ itemType, itemId }: EditedItem, names: string[]): Promise<Result<Values | null>> {
    return tryCatch(async () => {
      const table = editedTable(itemType);
      if (!table || !itemType || !itemId) return null;
      const rows = await this.database.select().from(table).where(eq(table.id, itemId));
      const row = rows.at(0);
      if (!row) return null;
      const stored = inputIn(itemType, row);
      const found = Object.fromEntries(
        names.map((name) => {
          const value = stored[name] ?? null;
          return [name, value instanceof Date ? value.toISOString() : value];
        }),
      );

      const columns: Columns = getTableColumns(table);
      for (const [name, value] of Object.entries(columnsIn(itemType, found))) {
        if (columns[name]?.getSQLType() !== "jsonb") continue;
        if (value === null) return null;
        const same = await this.database
          .select({ id: table.id })
          .from(table)
          .where(
            and(eq(table.id, itemId), sql`${columns[name]} = ${JSON.stringify(value)}::jsonb`),
          );
        if (same.length === 0) return null;
      }
      return found;
    });
  }

  /** Why an undo of this edit would leave the item as it is now, or null. */
  refusalOf(edit: SavedEdit): Promise<Result<PutBack["refusal"] | null>> {
    return tryCatch(async () => {
      const plan = await this.plan(this.database, edit);
      return "refusal" in plan ? plan.refusal : null;
    });
  }

  /** Writes the old values back. Call `forget` once the transaction is committed. */
  async putBack(tx: Transaction, edit: SavedEdit): Promise<PutBack> {
    const plan = await this.plan(tx, edit, { isLocked: true });
    if ("refusal" in plan) return plan;
    const { values, isLatest } = plan;
    const table = editedTable(edit.itemType);
    let revision = edit.revisionAfter;
    if (table && edit.itemId && Object.keys(values).length > 0) {
      const written = await tx
        .update(table)
        .set(values)
        .where(eq(table.id, edit.itemId))
        .returning({ revision: sql<string>`${table.revision}::text` });
      revision = written[0].revision;
    }
    // After somebody else's edit the item is not what it was before this one.
    return isLatest && revision ? { revision } : {};
  }

  /** Drops the copy of a macro that is kept to run it. */
  async forget({ itemType, itemId }: EditedItem): Promise<void> {
    if (itemType === "macro" && itemId) {
      await tryCatch(() => this.macros.invalidateCache(itemId));
    }
  }

  private async plan(
    database: DbOrTx,
    { itemType, itemId, input, before, revisionAfter }: SavedEdit,
    { isLocked = false } = {},
  ): Promise<Plan> {
    const table = editedTable(itemType);
    if (!table || !itemType || !itemId || !before || !revisionAfter) {
      return { refusal: "cannot_undo" };
    }
    const columns: Columns = getTableColumns(table);
    if (isLocked && columns.experimentId) {
      // First, as for a workbook that is attached. An edit of what is in an experiment updates the
      // experiment as well, so the other way round the two could wait for each other.
      const ofItem = sql`(SELECT ${columns.experimentId} FROM ${table} WHERE ${table.id} = ${itemId})`;
      await database
        .select({ id: experiments.id })
        .from(experiments)
        .where(eq(experiments.id, ofItem))
        .for("no key update");
    }
    const found = database.select().from(table).where(eq(table.id, itemId));
    const row = (await (isLocked ? found.for("update") : found)).at(0);
    if (!row) return { refusal: "changed_since" };

    const stored = (values: Values): Values =>
      Object.fromEntries(
        Object.entries(columnsIn(itemType, values)).map(([name, value]) => [
          name,
          columns[name]?.dataType === "date" && typeof value === "string" ? new Date(value) : value,
        ]),
      );
    const old = stored(before);
    const sent = stored(input);
    const isLatest = row.revision === revisionAfter;
    const differingFrom = (other: Values) =>
      Object.keys(old).filter((name) => !isDeepStrictEqual(old[name], other[name]));

    const edited = differingFrom(sent);
    const isUntouched = edited.every(
      (name) => standsAlone(itemType, name) && isDeepStrictEqual(row[name], sent[name]),
    );
    if (!isLatest && !isUntouched) return { refusal: "changed_since" };

    const names = isLatest ? differingFrom(row) : edited;
    const values = Object.fromEntries(names.map((name) => [name, old[name]]));
    const refusal = await this.forbidden(database, itemType, row, values);
    return refusal ? { refusal } : { values, isLatest };
  }

  /** What the platform refuses for an experiment and everything in it, an undo refuses as well. */
  private async forbidden(
    database: DbOrTx,
    itemType: string,
    row: Values,
    values: Values,
  ): Promise<NonNullable<PutBack["refusal"]> | null> {
    const experimentId = itemType === "experiment" ? row.id : row.experimentId;
    if (typeof experimentId !== "string") return null;
    const [{ status, visibility }] = await database
      .select({ status: experiments.status, visibility: experiments.visibility })
      .from(experiments)
      .where(eq(experiments.id, experimentId));
    if (status === "archived" && !("status" in values)) return "changed_since";
    if (!(values.embargoUntil instanceof Date)) return null;
    if (visibility === "public") return "changed_since";
    // It would open the experiment to everyone at once.
    return values.embargoUntil <= new Date() ? "cannot_undo" : null;
  }
}
