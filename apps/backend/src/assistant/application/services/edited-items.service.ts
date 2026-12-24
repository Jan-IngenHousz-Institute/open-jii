import { Inject, Injectable, Logger } from "@nestjs/common";

import { zWorkbookCellArray } from "@repo/api/domains/workbook/workbook-cells.schema";
import { and, eq, protocols, sql, workbooks } from "@repo/database";
import type { DatabaseInstance, Transaction } from "@repo/database";

import { success, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { UpdateMacroDto } from "../../../macros/core/models/macro.model";
import { MacroRepository } from "../../../macros/core/repositories/macro.repository";
import { parseProtocolCode } from "../../../protocols/application/parse-protocol-code";
import type { UpdateProtocolDto } from "../../../protocols/core/models/protocol.model";
import { ProtocolRepository } from "../../../protocols/core/repositories/protocol.repository";
import type { UpdateWorkbookDto } from "../../../workbooks/core/models/workbook.model";
import { WorkbookRepository } from "../../../workbooks/core/repositories/workbook.repository";
import type { EditedType } from "../../core/change-rules";
import { decodeCode } from "../../core/macro-code";

type Values = Record<string, unknown>;

interface StoredItem {
  revision: string;
}

/** Stored as JSON, whose numbers can be longer than this process can hold. */
const JSON_COLUMNS = {
  protocol: { code: protocols.code },
  macro: {},
  workbook: { cells: workbooks.cells, metadata: workbooks.metadata },
} as const;

/** Reads the items the assistant can edit, and puts back what an edit replaced. */
@Injectable()
export class EditedItemsService {
  private readonly logger = new Logger(EditedItemsService.name);

  constructor(
    @Inject("DATABASE") private readonly database: DatabaseInstance,
    private readonly protocols: ProtocolRepository,
    private readonly macros: MacroRepository,
    private readonly workbooks: WorkbookRepository,
  ) {}

  /** The fields exactly as they are stored. */
  async find(type: EditedType, id: string): Promise<Result<Values | null>> {
    const found: Result<StoredItem | null> = await this.repositoryOf(type).find(id);
    if (found.isFailure()) return found;
    return success(found.value && { ...found.value });
  }

  /** The values as every read gives them. */
  asRead(type: EditedType, stored: Values): Values {
    if (type === "macro" && typeof stored.code === "string") {
      return { ...stored, code: decodeCode(stored.code) };
    }
    if (type === "protocol" && "code" in stored) {
      return { ...stored, code: parseProtocolCode(stored.code, this.logger) };
    }
    if (type === "workbook" && "cells" in stored) {
      return { ...stored, cells: zWorkbookCellArray.parse(stored.cells) };
    }
    return stored;
  }

  /**
   * Whether these values can be put back exactly. A number with more digits than this process can
   * hold was already rounded when it was read, for the model as well. And no column takes a null.
   */
  isExact(type: EditedType, id: string, values: Values): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const table = type === "workbook" ? workbooks : protocols;
      for (const [name, column] of Object.entries(JSON_COLUMNS[type])) {
        if (!(name in values)) continue;
        if (values[name] === null) return false;
        const same = await this.database
          .select({ id: table.id })
          .from(table)
          .where(and(eq(table.id, id), sql`${column} = ${JSON.stringify(values[name])}::jsonb`));
        if (same.length === 0) return false;
      }
      return true;
    });
  }

  /**
   * Writes stored values back if the item still has that revision, and gives the new one. Null when
   * it does not. Call `forget` once the transaction is committed.
   */
  async restore(
    tx: Transaction,
    { type, id }: { type: EditedType; id: string },
    values: Values,
    expectedRevision: string,
  ): Promise<string | null> {
    const change = { ...values, expectedRevision };
    const written: Result<StoredItem[]> = await this.repositoryOf(type).update(id, change, tx);
    // Thrown, so that the transaction ends.
    if (written.isFailure()) throw written.error;
    return written.value.at(0)?.revision ?? null;
  }

  /** Drops the copy of a macro that is kept to run it. */
  async forget(type: EditedType, id: string): Promise<void> {
    if (type === "macro") await tryCatch(() => this.macros.invalidateCache(id));
  }

  private repositoryOf(type: EditedType) {
    switch (type) {
      case "protocol":
        return {
          find: (id: string) => this.protocols.findOne(id),
          update: (id: string, values: UpdateProtocolDto, tx: Transaction) =>
            this.protocols.update(id, values, undefined, tx),
        };
      case "macro":
        return {
          find: (id: string) => this.macros.findById(id),
          update: (id: string, values: UpdateMacroDto, tx: Transaction) =>
            this.macros.update(id, values, tx),
        };
      case "workbook":
        return {
          find: (id: string) => this.workbooks.findById(id),
          update: (id: string, values: UpdateWorkbookDto, tx: Transaction) =>
            this.workbooks.update(id, values, tx),
        };
    }
  }
}
