import { Logger } from "@nestjs/common";
import nock from "nock";
import type { MockInstance } from "vitest";

import { asc, eq, libraryDocuments, libraryPassages } from "@repo/database";

import { DatabricksAuthService } from "../../../common/modules/databricks/services/auth/auth.service";
import { DatabricksConfigService } from "../../../common/modules/databricks/services/config/config.service";
import { DatabricksGatewayService } from "../../../common/modules/databricks/services/gateway/gateway.service";
import { ErrorCodes } from "../../../common/utils/error-codes";
import { assertSuccess } from "../../../common/utils/fp-utils";
import { mockGatewayEmbeddings } from "../../../test/gateway-embeddings";
import { inventedArticle } from "../../../test/invented-article";
import { TestHarness } from "../../../test/test-harness";
import { articleDigest, parseArticle } from "../../core/papers/article";
import type { Paper } from "../../core/papers/paper-list.schema";
import { LibraryRepository } from "../../core/repositories/library.repository";
import { DocsSourceService } from "./docs-source.service";
import { LibrarySyncService } from "./library-sync.service";
import { PaperSourceService } from "./paper-source.service";

const DOCS = "https://docs.openjii.org";
const PMC_PATH = "/europepmc/webservices/rest/PMC1/fullTextXML";

const page = (name: string, text = `All about ${name}.`) => ({
  url: `${DOCS}/guide/${name}`,
  title: `Page ${name}`,
  description: null,
  sections: [{ heading: "Basics", anchor: "basics", text }],
});
const [section] = page("c").sections;
const broken = (changes: Partial<ReturnType<typeof page>>) => ({
  pages: [page("a", "Changed."), page("b"), { ...page("c"), ...changes }],
});
const paper = (status: Paper["decision"]["status"], changes: Partial<Paper> = {}): Paper => ({
  pmcid: "PMC1",
  doi: "10.5555/invented.1",
  title: "The Moonfern glow meter",
  authors: ["A. Nobody"],
  year: 2026,
  licence: "CC BY 4.0",
  licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
  licenceStatedAt: "https://example.org/invented",
  digest: articleDigest(parseArticle(inventedArticle()).sections),
  decision: { status, date: "2026-12-24", role: "tester" },
  ...changes,
});

describe("LibrarySyncService", () => {
  const testApp = TestHarness.App;
  let batches: string[][];
  let errors: MockInstance<Logger["error"]>;

  const syncWith = (papers: Paper[] = [], gateway?: DatabricksGatewayService) =>
    new LibrarySyncService(
      testApp.module.get(LibraryRepository),
      gateway ?? testApp.module.get(DatabricksGatewayService),
      testApp.module.get(DocsSourceService),
      testApp.module.get(PaperSourceService),
      papers,
    );
  const serveDocs = (body: unknown) =>
    nock(DOCS)
      .get("/library.json")
      .reply(200, body as nock.Body);
  const serveArticle = (xml = inventedArticle()) =>
    nock("https://www.ebi.ac.uk").get(PMC_PATH).reply(200, xml);
  const syncDocs = async (...pages: ReturnType<typeof page>[]) => {
    serveDocs({ pages });
    await syncWith().sync();
  };
  const stored = () =>
    testApp.database
      .select({
        key: libraryDocuments.key,
        text: libraryPassages.text,
        link: libraryPassages.link,
      })
      .from(libraryDocuments)
      .innerJoin(libraryPassages, eq(libraryPassages.documentId, libraryDocuments.id))
      .orderBy(asc(libraryDocuments.key), asc(libraryPassages.position));
  const storedTexts = async () => (await stored()).map(({ text }) => text);
  const errorCodes = () =>
    errors.mock.calls.map(([entry]) => (entry as { errorCode?: string }).errorCode);

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testApp.module.get(DatabricksAuthService).clearTokenCache();
    nock.cleanAll();
    batches = mockGatewayEmbeddings();
    errors = vi.spyOn(Logger.prototype, "error").mockReturnValue(undefined);
  });

  afterEach(() => {
    testApp.afterEach();
    nock.cleanAll();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("stores each page with its links and makes no embedding call when nothing changed", async () => {
    await syncDocs({ ...page("a"), description: null }, page("b"));

    expect(await stored()).toEqual([
      { key: "/guide/a", text: "All about a.", link: `${DOCS}/guide/a#basics` },
      { key: "/guide/b", text: "All about b.", link: `${DOCS}/guide/b#basics` },
    ]);
    expect(batches).toEqual([["Page a\nBasics\nAll about a."], ["Page b\nBasics\nAll about b."]]);

    await syncDocs(page("a"), page("b"));

    expect(batches).toHaveLength(2);
    expect(errors).not.toHaveBeenCalled();
  });

  it("stores each page once when two tasks sync at the same time", async () => {
    serveDocs({ pages: [page("a"), page("b")] });
    serveDocs({ pages: [page("a"), page("b")] });

    await Promise.all([syncWith().sync(), syncWith().sync()]);

    expect(await storedTexts()).toEqual(["All about a.", "All about b."]);
    expect(errors).not.toHaveBeenCalled();
  });

  it.each([
    ["replace", [page("a"), page("b")]],
    ["add", [page("b")]],
  ])("does not %s a page that another run wrote in the meantime", async (_name, before) => {
    await syncDocs(...before);
    const gateway = testApp.module.get(DatabricksGatewayService);
    const slow = Object.create(gateway) as DatabricksGatewayService;
    slow.embed = async (texts) => {
      await syncDocs(page("a", "Fresh."), page("b"));
      return gateway.embed(texts);
    };

    serveDocs({ pages: [page("a", "Late."), page("b")] });
    await syncWith([], slow).sync();

    expect(await storedTexts()).toEqual(["Fresh.", "All about b."]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("does not remove a page that another run wrote in the meantime", async () => {
    await syncDocs(page("a"), page("b"));
    const repository = testApp.module.get(LibraryRepository);
    const before = await repository.listDocuments();
    assertSuccess(before);
    await syncDocs(page("a", "Fresh."), page("b"));

    const removed = await repository.removeDocuments(before.value);

    assertSuccess(removed);
    expect(removed.value).toEqual(["/guide/b"]);
    expect(await storedTexts()).toEqual(["Fresh."]);
  });

  it("stores a page with more passages than one statement can take", async () => {
    const repository = testApp.module.get(LibraryRepository);
    const embedding = new Array<number>(DatabricksGatewayService.EMBEDDING_DIMENSIONS).fill(1);
    const passages = Array.from({ length: 11_000 }, (_, index) => ({
      heading: null,
      link: `${DOCS}/guide/long`,
      text: `Passage ${index}`,
      embedding,
    }));

    const replaced = await repository.replaceDocument(
      undefined,
      {
        kind: "docs",
        key: "/guide/long",
        title: "Long",
        url: `${DOCS}/guide/long`,
        citation: null,
      },
      { digest: "long", embeddingModel: DatabricksGatewayService.EMBEDDING_MODEL },
      passages,
    );

    assertSuccess(replaced);
    expect(await storedTexts()).toEqual(passages.map(({ text }) => text));
  });

  it("replaces a changed page, adds a new one and removes a missing one", async () => {
    await syncDocs(page("a"), page("b"), page("c"));
    batches.length = 0;

    await syncDocs(page("a"), page("b", "Rewritten."), page("d"));

    expect(await stored()).toMatchObject([
      { key: "/guide/a", text: "All about a." },
      { key: "/guide/b", text: "Rewritten." },
      { key: "/guide/d", text: "All about d." },
    ]);
    expect(batches).toEqual([["Page b\nBasics\nRewritten."], ["Page d\nBasics\nAll about d."]]);
  });

  it("removes nothing when it is given nothing to remove", async () => {
    await syncDocs(page("a"));

    const removed = await testApp.module.get(LibraryRepository).removeDocuments([]);

    assertSuccess(removed);
    expect(removed.value).toEqual([]);
    expect(await storedTexts()).toEqual(["All about a."]);
  });

  it.each([
    ["is not JSON", "<html>Moved</html>"],
    ["lists no pages", { pages: [] }],
    ["has a page without sections", broken({ sections: [] })],
    ["has a page of blank text", broken(page("c", "\n"))],
    ["has text Postgres cannot store", broken(page("c", "\0"))],
    [
      "has an anchor that cannot be linked",
      broken({ sections: [{ ...section, anchor: "\ud800" }] }),
    ],
    ["has a page of another site", broken({ url: "https://elsewhere.example.org/guide/c" })],
    ["has an address with credentials", broken({ url: "https://me:key@docs.openjii.org/guide/c" })],
    ["has an address with a fragment", broken({ url: `${DOCS}/guide/c#basics` })],
    ["lists a page twice", { pages: [page("a", "Changed."), page("a"), page("b"), page("c")] }],
    ["would remove more than half of the pages", { pages: [page("a", "Changed.")] }],
  ])("changes nothing when the docs file %s", async (_name, body) => {
    await syncDocs(page("a"), page("b"), page("c"));

    serveDocs(body);
    await syncWith().sync();

    expect(await storedTexts()).toEqual(["All about a.", "All about b.", "All about c."]);
    expect(errorCodes()).toEqual([ErrorCodes.LIBRARY_DOCS_REFUSED]);
  });

  it.each([
    ["is down", 503, {}],
    ["redirects to another site", 302, { location: "https://elsewhere.example.org/library.json" }],
  ])("changes nothing when the docs site %s", async (_name, status, headers) => {
    await syncDocs(page("a"));

    nock(DOCS).get("/library.json").reply(status, "", headers);
    await syncWith().sync();

    expect(await storedTexts()).toEqual(["All about a."]);
    expect(errorCodes()).toEqual([ErrorCodes.LIBRARY_DOCS_REFUSED]);
  });

  it("keeps the old passages until every new embedding has arrived", async () => {
    await syncDocs(page("a"), page("b"));
    const long = Array.from({ length: 40 }, (_, index) => `${index} ${"word ".repeat(150)}`);

    nock.cleanAll();
    const gateway = nock(`${process.env.DATABRICKS_HOST}`).post(
      `${DatabricksGatewayService.GATEWAY_ENDPOINT}/embeddings`,
    );
    // The page needs two batches. The first succeeds and the second is refused.
    gateway.reply(200, (_uri, body) => ({
      data: (body as { input: string[] }).input.map((_text, index) => ({
        index,
        embedding: new Array<number>(1024).fill(0.1),
      })),
    }));
    nock(`${process.env.DATABRICKS_HOST}`)
      .post(`${DatabricksGatewayService.GATEWAY_ENDPOINT}/embeddings`)
      .reply(400);
    await syncDocs(page("a", long.join("\n")), page("b"));

    expect(await storedTexts()).toEqual(["All about a.", "All about b."]);
    expect(errorCodes()).toContain(ErrorCodes.LIBRARY_SYNC_FAILED);

    batches = mockGatewayEmbeddings();
    await syncDocs(page("a", "Short again."), page("b"));

    expect(await storedTexts()).toEqual(["Short again.", "All about b."]);
  });

  it("embeds a document again when the model changes", async () => {
    await syncDocs(page("a"));
    await testApp.database.update(libraryDocuments).set({ embeddingModel: "older-model" });

    await syncDocs(page("a"));

    expect(batches).toHaveLength(2);
  });

  it("does nothing without Databricks settings", async () => {
    vi.spyOn(testApp.module.get(DatabricksConfigService), "getHost").mockReturnValue(
      "http://127.0.0.1:9",
    );
    const docs = serveDocs({ pages: [page("a")] });
    const article = serveArticle();

    await syncWith([paper("approved")]).sync();

    expect(docs.isDone()).toBe(false);
    expect(article.isDone()).toBe(false);
    expect(await stored()).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });

  describe("papers", () => {
    const syncPapers = async (...papers: Paper[]) => {
      serveDocs({ pages: [page("a")] });
      await syncWith(papers).sync();
    };
    const storedPapers = () =>
      testApp.database.select().from(libraryDocuments).where(eq(libraryDocuments.kind, "paper"));

    it("stores an approved paper with its citation and does not fetch it again", async () => {
      serveArticle();
      await syncPapers(paper("approved"));

      expect(await storedPapers()).toMatchObject([
        {
          key: "PMC1",
          url: "https://doi.org/10.5555/invented.1",
          citation: { authors: ["A. Nobody"], year: 2026, licence: "CC BY 4.0" },
        },
      ]);
      expect(await stored()).toContainEqual({
        key: "PMC1",
        text: expect.stringContaining("Table 1 (table not included)") as string,
        link: "https://pmc.ncbi.nlm.nih.gov/articles/PMC1/#s3",
      });

      const again = serveArticle();
      await syncPapers(paper("approved"));

      expect(again.isDone()).toBe(false);
      expect(errors).not.toHaveBeenCalled();
    });

    it.each(["proposed", "removed"] as const)("never fetches a %s paper", async (status) => {
      const article = serveArticle();

      await syncPapers(paper(status));

      expect(article.isDone()).toBe(false);
      expect(await storedPapers()).toEqual([]);
    });

    it("stores nothing when the text is not the approved text", async () => {
      serveArticle(inventedArticle({ finding: "Shaded leaves glowed 11" }));

      await syncPapers(paper("approved"));

      expect(await storedPapers()).toEqual([]);
      expect(errorCodes()).toEqual([ErrorCodes.LIBRARY_PAPER_CHANGED]);
      expect(JSON.stringify(errors.mock.calls)).not.toContain("glowed");
    });

    it("stores nothing when Europe PMC does not answer with an article", async () => {
      nock("https://www.ebi.ac.uk").get(PMC_PATH).reply(200, "<html><p>Busy</p></html>");

      await syncPapers(paper("approved"));

      expect(await storedPapers()).toEqual([]);
      expect(errorCodes()).toEqual([ErrorCodes.LIBRARY_SYNC_FAILED]);
    });

    it("deletes a copy of a text that is no longer the approved one, before it reads the new one", async () => {
      serveArticle();
      await syncPapers(paper("approved"));

      nock("https://www.ebi.ac.uk").get(PMC_PATH).reply(503);
      await syncPapers(paper("approved", { digest: "b".repeat(64) }));

      expect(await storedPapers()).toEqual([]);
    });

    it("replaces a paper when its new text is approved", async () => {
      serveArticle();
      await syncPapers(paper("approved"));

      const article = inventedArticle({ finding: "Shaded leaves glowed 11" });
      serveArticle(article);
      await syncPapers(
        paper("approved", { digest: articleDigest(parseArticle(article).sections) }),
      );

      expect((await storedTexts()).join()).toContain("glowed 11");
      expect(await storedPapers()).toHaveLength(1);
    });

    it("deletes a removed paper that a task of the previous release stored once more", async () => {
      await syncPapers(paper("removed"));
      serveArticle();
      await syncPapers(paper("approved"));
      expect(await storedPapers()).toHaveLength(1);

      await syncPapers(paper("removed"));

      expect(await storedPapers()).toEqual([]);
    });

    it("deletes a removed paper and its passages, even when the docs cannot be read", async () => {
      serveArticle();
      await syncPapers(paper("approved"));

      nock(DOCS).get("/library.json").reply(503);
      await syncWith([paper("removed")]).sync();

      expect(await stored()).toMatchObject([{ key: "/guide/a" }]);
    });
  });
});
