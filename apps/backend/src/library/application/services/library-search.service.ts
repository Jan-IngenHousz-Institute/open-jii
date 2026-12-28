import { Inject, Injectable } from "@nestjs/common";

import { DatabricksGatewayService } from "../../../common/modules/databricks/services/gateway/gateway.service";
import type { RequestTags } from "../../../common/modules/databricks/services/gateway/gateway.types";
import { success } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { FoundPassage, LibraryKind } from "../../core/models/library.model";
import { paperDocument } from "../../core/papers/paper-document";
import { isApproved } from "../../core/papers/paper-list.schema";
import type { Paper } from "../../core/papers/paper-list.schema";
import { LibraryRepository } from "../../core/repositories/library.repository";
import { PAPER_LIST } from "./library-sync.service";

const CANDIDATES = 40;
const RANK_OFFSET = 60;
const MAX_PER_DOCUMENT = 2;
// A researcher waits for this one, so it gets far less time than the sync does.
const QUESTION_TIMEOUT_MS = 5000;

export interface LibrarySearchResult {
  passages: FoundPassage[];
  /** True when the question could not be embedded, so only matching words were searched. */
  wordsOnly: boolean;
}

/** Merges rankings by reciprocal rank, so their scores never have to be comparable. */
function fuse(rankings: FoundPassage[][]): FoundPassage[] {
  const merged = new Map<string, { passage: FoundPassage; score: number }>();
  for (const ranking of rankings) {
    for (const [index, passage] of ranking.entries()) {
      const key = `${passage.documentId}:${passage.position}`;
      const entry = merged.get(key) ?? { passage, score: 0 };
      entry.score += 1 / (RANK_OFFSET + index + 1);
      merged.set(key, entry);
    }
  }
  return [...merged.values()].sort((a, b) => b.score - a.score).map(({ passage }) => passage);
}

@Injectable()
export class LibrarySearchService {
  constructor(
    private readonly repository: LibraryRepository,
    private readonly gateway: DatabricksGatewayService,
    @Inject(PAPER_LIST) private readonly papers: Paper[],
  ) {}

  /**
   * The best passages for a question, best first. There is no score to judge them by: in our
   * measurements no threshold separated questions the library can answer from those it cannot.
   */
  async search(
    question: string,
    options: { limit: number; kind?: LibraryKind; signal?: AbortSignal; tags?: RequestTags },
  ): Promise<Result<LibrarySearchResult>> {
    // Postgres refuses a NUL character.
    const text = question.replaceAll("\0", " ");
    const { signal, tags } = options;
    const embedding = this.gateway.isConfigured()
      ? await this.gateway.embed([text], { timeoutMs: QUESTION_TIMEOUT_MS, signal, tags })
      : null;
    const vector = embedding?.isSuccess() ? embedding.value[0] : null;

    const candidates = await this.repository.findCandidates({
      question: text,
      embedding: vector && { model: DatabricksGatewayService.EMBEDDING_MODEL, vector },
      kind: options.kind,
      // A copy that is not what this list approves is out of the results before the sync deletes it.
      approvedPapers: this.papers.filter(isApproved).map((paper) => paperDocument(paper).digest),
      limit: CANDIDATES,
    });
    if (candidates.isFailure()) return candidates;

    const perDocument = new Map<string, number>();
    const passages = fuse([candidates.value.byWords, candidates.value.byMeaning])
      .filter(({ documentId }) => {
        const count = (perDocument.get(documentId) ?? 0) + 1;
        perDocument.set(documentId, count);
        return count <= MAX_PER_DOCUMENT;
      })
      .slice(0, options.limit);
    return success({ passages, wordsOnly: vector === null });
  }
}
