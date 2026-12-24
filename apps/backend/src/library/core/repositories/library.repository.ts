import { Inject, Injectable } from "@nestjs/common";

import {
  and,
  asc,
  cosineDistance,
  desc,
  eq,
  inArray,
  libraryDocuments,
  libraryPassages,
  or,
  sql,
} from "@repo/database";
import type { DatabaseInstance } from "@repo/database";

import { success, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type {
  EmbeddedPassage,
  FoundPassage,
  LibraryDocument,
  LibraryKind,
  StoredDocument,
} from "../models/library.model";

export interface CandidateQuery {
  question: string;
  embedding: { model: string; vector: number[] } | null;
  kind?: LibraryKind;
  /** The digests of the approved papers. No other paper is searched. */
  approvedPapers: string[];
  limit: number;
}

export interface Candidates {
  byWords: FoundPassage[];
  byMeaning: FoundPassage[];
}

// One statement takes at most 65,534 values, which a very long document would exceed.
const INSERT_BATCH = 1_000;

/** Two tasks can sync at once. A write goes through only while the document is as its run read it. */
function isStill({ id, digest, embeddingModel }: StoredDocument) {
  return and(
    eq(libraryDocuments.id, id),
    eq(libraryDocuments.digest, digest),
    eq(libraryDocuments.embeddingModel, embeddingModel),
  );
}

@Injectable()
export class LibraryRepository {
  constructor(@Inject("DATABASE") private readonly database: DatabaseInstance) {}

  async listDocuments(): Promise<Result<StoredDocument[]>> {
    return tryCatch(() =>
      this.database
        .select({
          id: libraryDocuments.id,
          kind: libraryDocuments.kind,
          key: libraryDocuments.key,
          digest: libraryDocuments.digest,
          embeddingModel: libraryDocuments.embeddingModel,
        })
        .from(libraryDocuments),
    );
  }

  /** Replaces the stored version, or adds the document. False when another run was first. */
  async replaceDocument(
    stored: StoredDocument | undefined,
    document: LibraryDocument,
    version: { digest: string; embeddingModel: string },
    passages: EmbeddedPassage[],
  ): Promise<Result<boolean>> {
    const { kind, key, title, url, citation } = document;
    const content = { title, url, citation, ...version };
    return tryCatch(() =>
      this.database.transaction(async (tx) => {
        const written = stored
          ? await tx
              .update(libraryDocuments)
              .set({ ...content, syncedAt: sql`now()` })
              .where(isStill(stored))
              .returning({ id: libraryDocuments.id })
          : await tx
              .insert(libraryDocuments)
              .values({ kind, key, ...content })
              .onConflictDoNothing()
              .returning({ id: libraryDocuments.id });
        if (written.length === 0) return false;

        const documentId = written[0].id;
        await tx.delete(libraryPassages).where(eq(libraryPassages.documentId, documentId));
        const rows = passages.map((passage, position) => ({ documentId, position, ...passage }));
        for (let start = 0; start < rows.length; start += INSERT_BATCH) {
          await tx.insert(libraryPassages).values(rows.slice(start, start + INSERT_BATCH));
        }
        return true;
      }),
    );
  }

  /** The keys of the documents it removed, without those another run changed first. */
  async removeDocuments(stored: StoredDocument[]): Promise<Result<string[]>> {
    // Without a condition the delete below would empty the library.
    if (stored.length === 0) return success([]);
    return tryCatch(async () => {
      const removed = await this.database
        .delete(libraryDocuments)
        .where(or(...stored.map(isStill)))
        .returning({ key: libraryDocuments.key });
      return removed.map(({ key }) => key);
    });
  }

  /** Both rankings come from one snapshot, so a sync in between cannot mix two versions of a page. */
  async findCandidates(query: CandidateQuery): Promise<Result<Candidates>> {
    const searchable = and(
      or(eq(libraryDocuments.kind, "docs"), inArray(libraryDocuments.digest, query.approvedPapers)),
      query.kind && eq(libraryDocuments.kind, query.kind),
    );
    const found = {
      documentId: libraryPassages.documentId,
      position: libraryPassages.position,
      kind: libraryDocuments.kind,
      title: libraryDocuments.title,
      url: libraryDocuments.url,
      citation: libraryDocuments.citation,
      heading: libraryPassages.heading,
      link: libraryPassages.link,
      text: libraryPassages.text,
    };
    const order = [asc(libraryDocuments.key), asc(libraryPassages.position)];

    return tryCatch(() =>
      this.database.transaction(
        async (tx) => {
          const passages = () =>
            tx
              .select(found)
              .from(libraryPassages)
              .innerJoin(libraryDocuments, eq(libraryDocuments.id, libraryPassages.documentId));

          // Any word may match. Requiring them all, as the resource search does, finds almost
          // nothing for a full question.
          const words = sql`replace(plainto_tsquery('english', ${query.question})::text, '&', '|')::tsquery`;
          const byWords = await passages()
            .where(and(searchable, sql`${libraryPassages.searchVector} @@ ${words}`))
            .orderBy(desc(sql`ts_rank(${libraryPassages.searchVector}, ${words})`), ...order)
            .limit(query.limit);

          const byMeaning = query.embedding
            ? await passages()
                .where(and(searchable, eq(libraryDocuments.embeddingModel, query.embedding.model)))
                .orderBy(
                  cosineDistance(libraryPassages.embedding, query.embedding.vector),
                  ...order,
                )
                .limit(query.limit)
            : [];
          return { byWords, byMeaning };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      ),
    );
  }
}
