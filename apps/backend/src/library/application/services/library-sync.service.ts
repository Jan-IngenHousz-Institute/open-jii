import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";

import { DatabricksGatewayService } from "../../../common/modules/databricks/services/gateway/gateway.service";
import { ErrorCodes } from "../../../common/utils/error-codes";
import type { AppError } from "../../../common/utils/fp-utils";
import type { LibraryDocument, Passage, StoredDocument } from "../../core/models/library.model";
import { articleDigest } from "../../core/papers/article";
import { paperDocument } from "../../core/papers/paper-document";
import { isApproved } from "../../core/papers/paper-list.schema";
import type { ApprovedPaper, Paper } from "../../core/papers/paper-list.schema";
import { toPassages, versionOf } from "../../core/passages";
import { LibraryRepository } from "../../core/repositories/library.repository";
import { DocsSourceService } from "./docs-source.service";
import { PaperSourceService } from "./paper-source.service";

export const PAPER_LIST = Symbol("PAPER_LIST");

const MODEL = DatabricksGatewayService.EMBEDDING_MODEL;

/** Keeps the stored copy of the docs and the approved papers current. README.md has the rules. */
@Injectable()
export class LibrarySyncService {
  private readonly logger = new Logger(LibrarySyncService.name);

  constructor(
    private readonly repository: LibraryRepository,
    private readonly gateway: DatabricksGatewayService,
    private readonly docsSource: DocsSourceService,
    private readonly paperSource: PaperSourceService,
    @Inject(PAPER_LIST) private readonly papers: Paper[],
  ) {}

  @Cron(CronExpression.EVERY_HOUR, { name: "library-sync" })
  async sync(): Promise<void> {
    if (!this.gateway.isConfigured()) return;

    const stored = await this.repository.listDocuments();
    if (stored.isFailure()) {
      this.logFailure("listDocuments", stored.error);
      return;
    }
    await this.syncPapers(stored.value.filter(({ kind }) => kind === "paper"));
    await this.syncDocs(stored.value.filter(({ kind }) => kind === "docs"));
  }

  private async syncDocs(stored: StoredDocument[]): Promise<void> {
    const pages = await this.docsSource.readPages();
    if (pages.isFailure()) {
      this.refuseDocs(pages.error.message);
      return;
    }

    const listed = new Set(pages.value.map(({ document }) => document.key));
    const gone = stored.filter(({ key }) => !listed.has(key));
    if (gone.length * 2 > stored.length) {
      this.refuseDocs(`The docs file would remove ${gone.length} of ${stored.length} pages`);
      return;
    }
    await this.remove(gone);

    const current = new Map(stored.map((document) => [document.key, document]));
    for (const { document, passages } of pages.value) {
      const digest = versionOf([document, passages]);
      const old = current.get(document.key);
      if (old?.digest === digest && old.embeddingModel === MODEL) continue;
      if (!(await this.store(old, document, digest, passages))) return;
    }
  }

  private async syncPapers(stored: StoredDocument[]): Promise<void> {
    const approved = this.papers
      .filter(isApproved)
      .map((paper) => ({ paper, ...paperDocument(paper) }));
    const digests = new Set(approved.map(({ digest }) => digest));
    await this.remove(stored.filter(({ digest }) => !digests.has(digest)));

    const current = new Map(stored.map((document) => [document.digest, document]));
    for (const { paper, document, digest } of approved) {
      // The digest stands for the approved text, so an unchanged paper is not fetched again.
      const old = current.get(digest);
      if (old?.embeddingModel === MODEL) continue;
      const passages = await this.readPaper(paper);
      if (passages && !(await this.store(old, document, digest, passages))) return;
    }
  }

  private async readPaper(paper: ApprovedPaper): Promise<Passage[] | null> {
    const sections = await this.paperSource.readSections(paper);
    if (sections.isFailure()) {
      this.logFailure("readSections", sections.error, paper.pmcid);
      return null;
    }
    if (articleDigest(sections.value) !== paper.digest) {
      this.logger.error({
        msg: "The text of this paper is not the text JII approved. It needs a new review.",
        errorCode: ErrorCodes.LIBRARY_PAPER_CHANGED,
        operation: "readPaper",
        document: paper.pmcid,
      });
      return null;
    }
    return toPassages(sections.value, `https://pmc.ncbi.nlm.nih.gov/articles/${paper.pmcid}/`);
  }

  /** False when the gateway is out of reach, so the rest waits for the next run. */
  private async store(
    old: StoredDocument | undefined,
    document: LibraryDocument,
    digest: string,
    passages: Passage[],
  ): Promise<boolean> {
    const embeddings = await this.gateway.embed(
      passages.map(({ heading, text }) =>
        [document.title, heading, text].filter(Boolean).join("\n"),
      ),
    );
    if (embeddings.isFailure()) {
      this.logFailure("embed", embeddings.error, document.key);
      return embeddings.error.statusCode < 500;
    }

    const replaced = await this.repository.replaceDocument(
      old,
      document,
      { digest, embeddingModel: MODEL },
      passages.map((passage, index) => ({ ...passage, embedding: embeddings.value[index] })),
    );
    if (replaced.isFailure()) {
      this.logFailure("replaceDocument", replaced.error, document.key);
    } else if (replaced.value) {
      this.logChange("replaceDocument", [document.key]);
    }
    return true;
  }

  private async remove(documents: StoredDocument[]): Promise<void> {
    const removed = await this.repository.removeDocuments(documents);
    if (removed.isFailure()) {
      this.logFailure("removeDocuments", removed.error, documents.map(({ key }) => key).join(", "));
    } else if (removed.value.length > 0) {
      this.logChange("removeDocuments", removed.value);
    }
  }

  private logChange(operation: string, documents: string[]): void {
    this.logger.log({ msg: "Library changed", operation, documents });
  }

  private logFailure(operation: string, error: AppError, document?: string): void {
    this.logger.error({
      msg: "Library sync failed",
      errorCode: ErrorCodes.LIBRARY_SYNC_FAILED,
      operation,
      document,
      reason: error.message,
    });
  }

  private refuseDocs(reason: string): void {
    this.logger.error({
      msg: "Docs file refused, the stored pages stay as they are",
      errorCode: ErrorCodes.LIBRARY_DOCS_REFUSED,
      operation: "syncDocs",
      reason,
    });
  }
}
