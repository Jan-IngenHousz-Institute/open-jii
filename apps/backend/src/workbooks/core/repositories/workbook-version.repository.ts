import { Injectable, Inject } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";

import { and, desc, eq, inArray, workbooks, workbookVersions } from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { Result, tryCatch } from "../../../common/utils/fp-utils";
import { expectedRevision, staleSource } from "../../../common/utils/revision";
import { sameWorkbookDesign } from "../models/workbook-version.model";
import type {
  CreateWorkbookVersionDto,
  WorkbookVersionDto,
  WorkbookVersionRef,
} from "../models/workbook-version.model";

@Injectable()
export class WorkbookVersionRepository {
  constructor(
    @Inject("DATABASE")
    private readonly database: DatabaseInstance,
  ) {}

  async findByWorkbookId(workbookId: string): Promise<Result<WorkbookVersionDto[]>> {
    return tryCatch(async () => {
      const results = await this.database
        .select()
        .from(workbookVersions)
        .where(eq(workbookVersions.workbookId, workbookId))
        .orderBy(desc(workbookVersions.version));
      return results as WorkbookVersionDto[];
    });
  }

  /**
   * Look a version up within one workbook. `workbookId` is required rather than
   * optional on purpose: callers reach this from a route that authorizes the
   * workbook, and a lookup by version id alone would happily return a version of
   * some *other* workbook — handing back cells and entity snapshots the caller was
   * never authorized for. A version id that does not belong to `workbookId` is
   * indistinguishable here from one that does not exist.
   */
  async findById(id: string, workbookId: string): Promise<Result<WorkbookVersionDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select()
        .from(workbookVersions)
        .where(and(eq(workbookVersions.id, id), eq(workbookVersions.workbookId, workbookId)))
        .limit(1);
      if (result.length === 0) return null;
      return result[0] as WorkbookVersionDto;
    });
  }

  /** Identity only: nothing authorizes the workbook here, so no cells or snapshots. */
  async findWorkbookRefsByIds(ids: string[]): Promise<Result<WorkbookVersionRef[]>> {
    return tryCatch(async () => {
      if (ids.length === 0) {
        return [];
      }

      return await this.database
        .select({
          id: workbookVersions.id,
          workbookId: workbookVersions.workbookId,
          version: workbookVersions.version,
        })
        .from(workbookVersions)
        .where(inArray(workbookVersions.id, ids));
    });
  }

  async getLatestVersion(workbookId: string): Promise<Result<WorkbookVersionDto | null>> {
    return tryCatch(async () => {
      const result = await this.database
        .select()
        .from(workbookVersions)
        .where(eq(workbookVersions.workbookId, workbookId))
        .orderBy(desc(workbookVersions.version))
        .limit(1);
      if (result.length === 0) return null;
      return result[0] as WorkbookVersionDto;
    });
  }

  async create(
    data: Required<Omit<CreateWorkbookVersionDto, "version">>,
    options: { revision: string; reuseLatest: boolean },
  ): Promise<Result<{ version: WorkbookVersionDto; created: boolean }>> {
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        // Every publisher locks the draft before reading the last allocated number.
        const draft = await tx
          .select({ id: workbooks.id })
          .from(workbooks)
          .where(
            and(
              eq(workbooks.id, data.workbookId),
              expectedRevision(workbooks.revision, options.revision),
            ),
          )
          .for("update");
        if (!draft.length) throw staleSource();

        const [row] = await tx
          .select()
          .from(workbookVersions)
          .where(eq(workbookVersions.workbookId, data.workbookId))
          .orderBy(desc(workbookVersions.version))
          .limit(1);
        const latest = row as WorkbookVersionDto | undefined;
        if (
          options.reuseLatest &&
          latest &&
          sameWorkbookDesign(data, latest) &&
          isDeepStrictEqual(data.entitySnapshots, latest.entitySnapshots)
        ) {
          return { version: latest, created: false };
        }
        const [created] = await tx
          .insert(workbookVersions)
          .values({ ...data, version: (latest?.version ?? 0) + 1 })
          .returning();
        return { version: created as WorkbookVersionDto, created: true };
      }),
    );
  }
}
