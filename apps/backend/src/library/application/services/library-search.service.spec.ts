import nock from "nock";

import { DatabricksAuthService } from "../../../common/modules/databricks/services/auth/auth.service";
import { DatabricksConfigService } from "../../../common/modules/databricks/services/config/config.service";
import { DatabricksGatewayService } from "../../../common/modules/databricks/services/gateway/gateway.service";
import { assertSuccess } from "../../../common/utils/fp-utils";
import { fakeEmbedding, mockGatewayEmbeddings } from "../../../test/gateway-embeddings";
import { TestHarness } from "../../../test/test-harness";
import type { LibraryDocument } from "../../core/models/library.model";
import { paperDocument } from "../../core/papers/paper-document";
import type { ApprovedPaper, Paper } from "../../core/papers/paper-list.schema";
import { LibraryRepository } from "../../core/repositories/library.repository";
import { LibrarySearchService } from "./library-search.service";

const citation = {
  authors: ["A. Nobody"],
  year: 2026,
  doi: "10.5555/invented.1",
  licence: "CC BY 4.0",
  licenceUrl: "https://creativecommons.org/licenses/by/4.0/",
};
const paper = (status: Paper["decision"]["status"], digest = "a".repeat(64)): ApprovedPaper => ({
  ...citation,
  pmcid: "PMC1",
  title: "The Moonfern glow meter",
  licenceStatedAt: "https://example.org/invented",
  digest,
  decision: { status, date: "2026-12-24", role: "tester" },
});

describe("LibrarySearchService", () => {
  const testApp = TestHarness.App;

  const searchWith = (listed: Paper) =>
    new LibrarySearchService(
      testApp.module.get(LibraryRepository),
      testApp.module.get(DatabricksGatewayService),
      [listed],
    );
  const store = async (
    document: Pick<LibraryDocument, "key" | "title"> & Partial<LibraryDocument>,
    texts: string[],
    { embeddingModel = DatabricksGatewayService.EMBEDDING_MODEL, digest = "stored" } = {},
  ) => {
    const url = `https://docs.example.org${document.key}`;
    const result = await testApp.module.get(LibraryRepository).replaceDocument(
      undefined,
      { kind: "docs", url, citation: null, ...document },
      { digest, embeddingModel },
      texts.map((text, index) => ({
        heading: `Part ${index}`,
        link: `${url}#part-${index}`,
        text,
        embedding: fakeEmbedding(text),
      })),
    );
    assertSuccess(result);
  };
  const search = async (...args: Parameters<LibrarySearchService["search"]>) => {
    const result = await searchWith(paper("approved")).search(...args);
    assertSuccess(result);
    return result.value;
  };

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testApp.module.get(DatabricksAuthService).clearTokenCache();
    nock.cleanAll();
    mockGatewayEmbeddings();
    await store({ key: "/calibration", title: "Calibration" }, [
      "Approve a calibration run before use.",
      "Calibration needs a reference lamp.",
      "A calibration lasts one season.",
    ]);
    await store({ key: "/sharing", title: "Sharing" }, ["Invite a colleague to an experiment."]);
    const { document, digest } = paperDocument(paper("approved"));
    await store(document, ["Moonferns glow after calibration."], { digest });
  });

  afterEach(() => {
    testApp.afterEach();
    nock.cleanAll();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("returns the best passage first, with what is needed to cite it", async () => {
    const { passages, wordsOnly } = await search("Do moonferns glow at night?", { limit: 1 });

    expect(wordsOnly).toBe(false);
    expect(passages).toEqual([
      expect.objectContaining({
        kind: "paper",
        title: "The Moonfern glow meter",
        url: "https://doi.org/10.5555/invented.1",
        heading: "Part 0",
        link: "https://docs.example.orgPMC1#part-0",
        text: "Moonferns glow after calibration.",
        citation,
      }),
    ]);
  });

  it("gives at most two passages of one document", async () => {
    const { passages } = await search("calibration", { limit: 10 });

    expect(passages.filter(({ title }) => title === "Calibration")).toHaveLength(2);
  });

  it.each(["docs", "paper"] as const)("searches only %s when asked", async (kind) => {
    const { passages } = await search("calibration", { limit: 10, kind });

    expect(passages.length).toBeGreaterThan(0);
    expect(passages.every((passage) => passage.kind === kind)).toBe(true);
  });

  it.each([
    ["a proposed paper", paper("proposed")],
    ["a removed paper", paper("removed")],
    ["a paper approved with another text", paper("approved", "b".repeat(64))],
  ])("never finds %s, even while its passages are still stored", async (_name, listed) => {
    const result = await searchWith(listed).search("moonferns glow", { limit: 10 });

    assertSuccess(result);
    expect(result.value.passages.length).toBeGreaterThan(0);
    expect(result.value.passages.every(({ kind }) => kind === "docs")).toBe(true);
  });

  it("does not compare the question with embeddings of another model", async () => {
    await store({ key: "/old", title: "Old" }, ["Zebra crossing."], {
      embeddingModel: "older-model",
    });

    const { passages } = await search("something else entirely", { limit: 10 });

    expect(passages.map(({ title }) => title)).not.toContain("Old");
  });

  it("falls back to words and says so when the question cannot be embedded", async () => {
    nock.cleanAll();
    nock(`${process.env.DATABRICKS_HOST}`)
      .post(`${DatabricksGatewayService.GATEWAY_ENDPOINT}/embeddings`)
      .reply(400);

    const { passages, wordsOnly } = await search("How do I invite somebody?", { limit: 5 });

    expect(wordsOnly).toBe(true);
    expect(passages.map(({ title }) => title)).toEqual(["Sharing"]);
  });

  it("searches words only without Databricks settings", async () => {
    vi.spyOn(testApp.module.get(DatabricksConfigService), "getHost").mockReturnValue(
      "http://127.0.0.1:9",
    );

    expect(await search("invite", { limit: 5 })).toMatchObject({
      wordsOnly: true,
      passages: [{ title: "Sharing" }],
    });
  });

  it.each(["", "calibration\0", "?!", "the and of", "a' | b & !c:*"])(
    "survives the question %j",
    async (question) => {
      await expect(search(question, { limit: 5 })).resolves.toBeDefined();
    },
  );
});
