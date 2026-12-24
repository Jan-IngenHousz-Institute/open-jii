import { Injectable, Inject } from "@nestjs/common";

import { zProtocolFamily } from "@repo/api/domains/protocol/protocol.schema";
import {
  and,
  desc,
  eq,
  inArray,
  workbooks,
  workbookVersions,
  protocols,
  macros,
} from "@repo/database";
import type { DatabaseInstance, Transaction } from "@repo/database";

import {
  AppError,
  MissingWorkbookSourceError,
  Result,
  tryCatch,
} from "../../../common/utils/fp-utils";
import { atRevision } from "../../../common/utils/row-revision";
import {
  sameWorkbookDesign,
  workbookReferences,
  matchesSnapshot,
} from "../models/workbook-version.model";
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

  async matchesLiveSources(latest: WorkbookVersionDto): Promise<Result<boolean>> {
    return tryCatch(async () => {
      const refs = workbookReferences(latest.cells);
      return matchesSnapshot(refs, await this.sources(refs), latest.entitySnapshots, "drift");
    });
  }

  private async sources(refs: ReturnType<typeof workbookReferences>, tx?: Transaction) {
    // All publishers take the draft first, then protocols and macros in ID order.
    // SHARE prevents edits/deletes until insert. The execution cache cannot prove freshness.
    const db = tx ?? this.database;
    const live: WorkbookVersionDto["entitySnapshots"] = { protocols: {}, macros: {} };
    if (refs.protocols.length) {
      const query = db
        .select({ id: protocols.id, code: protocols.code, family: protocols.family })
        .from(protocols)
        .where(inArray(protocols.id, refs.protocols))
        .orderBy(protocols.id);
      for (const { id, ...snapshot } of await (tx ? query.for("share") : query))
        live.protocols[id] = {
          code: snapshot.code,
          family: zProtocolFamily.parse(snapshot.family),
        };
    }
    if (refs.macros.length) {
      const query = db
        .select({ id: macros.id, code: macros.code, language: macros.language })
        .from(macros)
        .where(inArray(macros.id, refs.macros))
        .orderBy(macros.id);
      for (const { id, ...snapshot } of await (tx ? query.for("share") : query))
        live.macros[id] = snapshot;
    }
    return live;
  }

  async create(
    data: Required<Omit<CreateWorkbookVersionDto, "version" | "entitySnapshots">>,
    options: {
      revision: string;
      reuseLatest: boolean;
      denied?: { kind: "protocol" | "macro"; id: string };
      notFound: { kind: "protocol" | "macro"; id: string }[];
    },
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
              atRevision(workbooks.revision, options.revision),
            ),
          )
          .for("update");
        if (!draft.length) throw AppError.staleSource();

        const refs = workbookReferences(data.cells);
        const entitySnapshots = await this.sources(refs, tx);
        // A newly appeared source did not pass the read check.
        if (
          options.notFound.some(({ kind, id }) =>
            Object.hasOwn(
              kind === "macro" ? entitySnapshots.macros : entitySnapshots.protocols,
              id,
            ),
          )
        )
          throw AppError.staleSource();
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
          matchesSnapshot(refs, entitySnapshots, latest.entitySnapshots, "reuse")
        ) {
          return { version: latest, created: false };
        }
        // Reusing an already readable version reveals no new source code.
        // Creating a version requires read access to every live source.
        if (options.denied)
          throw AppError.forbidden(
            `Cannot publish: no read access to referenced ${options.denied.kind} ${options.denied.id}`,
          );
        // The authorization result and locked lookup agree the reference is missing.
        // Expose only its position and ID from the caller's readable draft.
        const missing = options.notFound.at(0);
        if (missing) {
          // The workbook sidebar numbers design cells, skipping output rows.
          const index = data.cells
            .filter((cell) => cell.type !== "output")
            .findIndex((cell) => {
              if (cell.type !== missing.kind) return false;
              const id = cell.type === "protocol" ? cell.payload.protocolId : cell.payload.macroId;
              return id.toLowerCase() === missing.id;
            });
          if (index === -1) throw AppError.staleSource();
          throw new MissingWorkbookSourceError({
            kind: missing.kind,
            referenceId: missing.id,
            cellNumber: index + 1,
          });
        }
        if (
          refs.protocols.length !== Object.keys(entitySnapshots.protocols).length ||
          refs.macros.length !== Object.keys(entitySnapshots.macros).length
        )
          throw AppError.staleSource();
        const [created] = await tx
          .insert(workbookVersions)
          .values({ ...data, entitySnapshots, version: (latest?.version ?? 0) + 1 })
          .returning();
        return { version: created as WorkbookVersionDto, created: true };
      }),
    );
  }
}
