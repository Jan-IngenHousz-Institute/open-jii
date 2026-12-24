import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash } from "node:crypto";
import { z } from "zod";

import { experimentPath } from "@repo/api/domains/experiment/experiment-path";
import {
  FETCH_MAX_CHARACTERS,
  fetchItemUri,
  zFetchItemType,
  zFetchToolOutput,
} from "@repo/api/domains/search/fetch.tools.schema";
import type { FetchItemType, FetchToolOutput } from "@repo/api/domains/search/fetch.tools.schema";
import { searchResultPath } from "@repo/api/domains/search/search-result-path";
import { zWorkbookCellArray } from "@repo/api/domains/workbook/workbook-cells.schema";
import { bytesToText } from "@repo/api/transforms/base64-text";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { CanAccessGuard } from "../../../../authorization/can-access.guard";
import { AppError, failure, Result, success } from "../../../../common/utils/fp-utils";
import { GetExperimentAccessUseCase } from "../../../../experiments/application/use-cases/get-experiment-access/get-experiment-access";
import { GetMacroUseCase } from "../../../../macros/application/use-cases/get-macro/get-macro";
import { macroCodeHash } from "../../../../macros/core/models/macro.model";
import { parseProtocolCode } from "../../../../protocols/application/parse-protocol-code";
import { GetProtocolUseCase } from "../../../../protocols/application/use-cases/get-protocol/get-protocol";
import { GetWorkbookUseCase } from "../../../../workbooks/application/use-cases/get-workbook/get-workbook";

export interface FetchItemInput {
  id: unknown;
  type?: FetchItemType;
  offset?: number;
  revision?: string;
}

interface Item {
  title: string;
  path: string;
  content: Record<string, unknown> & { description: string | null };
}

export interface OpenedItem extends Item {
  id: string;
  type: FetchItemType;
}

const owner = (item: { organizationId: string | null; organizationName?: string | null }) => ({
  id: item.organizationId,
  name: item.organizationName ?? null,
});

@Injectable()
export class FetchItemUseCase {
  private readonly logger = new Logger(FetchItemUseCase.name);

  constructor(
    private readonly access: CanAccessGuard,
    private readonly authz: AuthorizationService,
    private readonly getExperiment: GetExperimentAccessUseCase,
    private readonly getProtocol: GetProtocolUseCase,
    private readonly getMacro: GetMacroUseCase,
    private readonly getWorkbook: GetWorkbookUseCase,
    private readonly config: ConfigService,
  ) {}

  /** An item as the researcher may read it, whole. */
  async open(
    userId: string,
    { id, type }: Pick<FetchItemInput, "id" | "type">,
  ): Promise<Result<OpenedItem>> {
    const parsed = z.guid().safeParse(id);
    if (!parsed.success) return failure(AppError.badRequest("Invalid id"));
    const itemId = parsed.data;
    const kind = type ? success(type) : await this.findType(itemId, userId);
    if (kind.isFailure()) return kind;
    await this.access.decide(userId, { resource: kind.value, action: "read" }, itemId);

    const item = await this.load(kind.value, itemId, userId);
    return item.isFailure() ? item : success({ ...item.value, id: itemId, type: kind.value });
  }

  async execute(
    userId: string,
    { id, type, offset = 0, revision: expected }: FetchItemInput,
  ): Promise<Result<FetchToolOutput>> {
    const result = await this.open(userId, { id, type });
    if (result.isFailure()) return result;
    const item = result.value;
    const document = JSON.stringify(item.content);
    const revision = createHash("sha256").update(document).digest("hex").slice(0, 16);

    if (offset > 0) {
      if (!expected) {
        return failure(
          AppError.badRequest(
            "revision is required when offset is above 0: pass the revision the earlier parts returned",
          ),
        );
      }
      if (expected !== revision) {
        return failure(
          AppError.conflict(
            "This item changed after the earlier parts were read: read it again from offset 0",
          ),
        );
      }
      if (offset >= document.length) {
        return failure(
          AppError.badRequest(
            `offset must be below ${document.length}, the length of this item's content`,
          ),
        );
      }
      if (/[\uDC00-\uDFFF]/.test(document[offset])) {
        return failure(
          AppError.badRequest(
            `offset ${offset} falls inside a character: offsets count UTF-16 code units, so pass the nextOffset the previous part returned`,
          ),
        );
      }
    }
    let end = Math.min(offset + FETCH_MAX_CHARACTERS, document.length);
    // Keep a surrogate pair in one part, so each part is valid text on its own.
    if (end < document.length && /[\uD800-\uDBFF]/.test(document[end - 1])) end -= 1;

    return success(
      zFetchToolOutput.parse({
        type: item.type,
        id: item.id,
        title: item.title,
        url: new URL(item.path, this.config.getOrThrow<string>("email.baseUrl")).href,
        uri: fetchItemUri(item.type, item.id),
        content: document.slice(offset, end),
        offset,
        length: document.length,
        nextOffset: end < document.length ? end : null,
        revision,
      }),
    );
  }

  private async findType(id: string, userId: string): Promise<Result<FetchItemType>> {
    const types = zFetchItemType.options;
    const owners = await Promise.all(types.map((type) => this.authz.getOwnership(type, id)));
    const found = types.filter((_, index) => owners[index] !== null);
    if (found.length === 0) {
      return failure(
        AppError.notFound(`No experiment, protocol, macro or workbook with ID ${id} was found`),
      );
    }
    if (found.length === 1) return success(found[0]);

    // Name only the kinds the caller may read, so a refusal does not reveal the others.
    const decisions = await Promise.all(
      found.map((type) =>
        this.authz.can(userId, { resourceType: type, resourceId: id, action: "read" }),
      ),
    );
    const readable = found.filter((_, index) => decisions[index].allow);
    if (readable.length === 0) {
      return failure(AppError.forbidden(`You cannot read the item with ID ${id}`));
    }
    if (readable.length > 1) {
      return failure(
        AppError.badRequest(
          `More than one item has ID ${id} (${readable.join(", ")}); pass type to say which one to read`,
        ),
      );
    }
    return success(readable[0]);
  }

  private async load(type: FetchItemType, id: string, userId: string): Promise<Result<Item>> {
    switch (type) {
      case "experiment": {
        const result = await this.getExperiment.execute(id, userId);
        if (result.isFailure()) return result;
        const { experiment } = result.value;
        return success({
          title: experiment.name,
          path: experimentPath(id, experiment.status === "archived"),
          content: {
            name: experiment.name,
            description: experiment.description,
            status: experiment.status,
            visibility: experiment.visibility,
            owner: owner(experiment),
            workbookId: experiment.workbookId,
            workbookVersionId: experiment.workbookVersionId,
            createdAt: experiment.createdAt,
            updatedAt: experiment.updatedAt,
            revision: experiment.revision,
          },
        });
      }
      case "protocol": {
        const result = await this.getProtocol.execute(id);
        if (result.isFailure()) return result;
        const protocol = result.value;
        return success({
          title: protocol.name,
          path: this.pagePath(type, id),
          content: {
            name: protocol.name,
            description: protocol.description,
            family: protocol.family,
            visibility: protocol.visibility,
            owner: owner(protocol),
            forkedFrom: protocol.forkedFrom,
            createdAt: protocol.createdAt,
            updatedAt: protocol.updatedAt,
            revision: protocol.revision,
            code: parseProtocolCode(protocol.code, this.logger),
          },
        });
      }
      case "macro": {
        const result = await this.getMacro.execute(id);
        if (result.isFailure()) return result;
        const macro = result.value;
        return success({
          title: macro.name,
          path: this.pagePath(type, id),
          content: {
            name: macro.name,
            description: macro.description,
            language: macro.language,
            visibility: macro.visibility,
            owner: owner(macro),
            forkedFrom: macro.forkedFrom,
            createdAt: macro.createdAt,
            updatedAt: macro.updatedAt,
            revision: macro.revision,
            codeHash: macroCodeHash(macro.code),
            code: bytesToText(Buffer.from(macro.code, "base64")),
          },
        });
      }
      case "workbook": {
        const result = await this.getWorkbook.execute(id, userId);
        if (result.isFailure()) return result;
        const workbook = result.value;
        return success({
          title: workbook.name,
          path: this.pagePath(type, id),
          content: {
            name: workbook.name,
            description: workbook.description,
            visibility: workbook.visibility,
            owner: owner(workbook),
            forkedFrom: workbook.forkedFrom,
            createdAt: workbook.createdAt,
            updatedAt: workbook.updatedAt,
            revision: workbook.revision,
            metadata: workbook.metadata,
            cells: zWorkbookCellArray.parse(workbook.cells),
          },
        });
      }
    }
  }

  private pagePath(type: Exclude<FetchItemType, "experiment">, id: string) {
    const path = searchResultPath({ type, id, parent: null });
    if (!path) throw new Error(`No page for ${type} ${id}`);
    return path;
  }
}
