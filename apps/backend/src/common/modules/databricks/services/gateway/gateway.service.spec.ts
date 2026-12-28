import { Logger } from "@nestjs/common";
import nock from "nock";

import { fakeEmbedding, mockGatewayEmbeddings } from "../../../../../test/gateway-embeddings";
import { TestHarness } from "../../../../../test/test-harness";
import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import { DatabricksAuthService } from "../auth/auth.service";
import { DatabricksGatewayService } from "./gateway.service";

describe("DatabricksGatewayService", () => {
  const testApp = TestHarness.App;
  const host = `${process.env.DATABRICKS_HOST}`;
  const path = `${DatabricksGatewayService.GATEWAY_ENDPOINT}/embeddings`;
  let gateway: DatabricksGatewayService;

  const embeddings = (count: number) => ({
    data: Array.from({ length: count }, (_, index) => ({
      index,
      embedding: fakeEmbedding(`text ${index}`),
    })),
  });

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    gateway = testApp.module.get(DatabricksGatewayService);
    testApp.module.get(DatabricksAuthService).clearTokenCache();
    nock.cleanAll();
    nock(host)
      .post(DatabricksAuthService.TOKEN_ENDPOINT)
      .reply(200, { access_token: "mock-token", expires_in: 3600, token_type: "Bearer" });
  });

  afterEach(() => {
    testApp.afterEach();
    nock.cleanAll();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("sends the model and token, and orders the answer by index", async () => {
    nock(host, { reqheaders: { authorization: "Bearer mock-token" } })
      .post(path, { model: DatabricksGatewayService.EMBEDDING_MODEL, input: ["one", "two"] })
      .reply(200, {
        data: [
          { index: 1, embedding: fakeEmbedding("two") },
          { index: 0, embedding: fakeEmbedding("one") },
        ],
      });

    const result = await gateway.embed(["one", "two"]);

    assertSuccess(result);
    expect(result.value).toEqual([fakeEmbedding("one"), fakeEmbedding("two")]);
  });

  it("splits many texts into batches and keeps their order", async () => {
    nock.cleanAll();
    const batches = mockGatewayEmbeddings();
    const texts = Array.from({ length: 70 }, (_, index) => `text ${"x".repeat(index + 1)}`);

    const result = await gateway.embed(texts);

    assertSuccess(result);
    expect(batches.map((batch) => batch.length)).toEqual([32, 32, 6]);
    expect(result.value).toEqual(texts.map(fakeEmbedding));
  });

  it("says whom a request was made for", async () => {
    const sent: string[] = [];
    nock(host)
      .post(path)
      .twice()
      .reply(200, function () {
        sent.push(String(this.req.headers["databricks-ai-gateway-request-tags"]));
        return embeddings(1);
      });
    const tags = { turnId: "turn", userId: "researcher", organizationId: null };
    assertSuccess(await gateway.embed(["one"], { tags }));
    assertSuccess(await gateway.embed(["one"]));
    expect(sent).toEqual(['{"turn_id":"turn","user_id":"researcher"}', "undefined"]);
  });

  it.each([429, 500, 503])("tries once more after a %i", async (status) => {
    nock(host).post(path).reply(status);
    nock(host).post(path).reply(200, embeddings(1));

    assertSuccess(await gateway.embed(["one"]));
  });

  it("gives up after the second failure", async () => {
    nock(host).post(path).times(2).reply(503);
    const third = nock(host).post(path).reply(200, embeddings(1));

    const result = await gateway.embed(["one"]);

    assertFailure(result);
    expect(result.error.statusCode).toBe(503);
    expect(third.isDone()).toBe(false);
  });

  it.each([400, 403])("does not repeat a %i", async (status) => {
    nock(host).post(path).reply(status);
    const second = nock(host).post(path).reply(200, embeddings(1));

    assertFailure(await gateway.embed(["one"]));
    expect(second.isDone()).toBe(false);
  });

  it("stops waiting at the timeout", async () => {
    nock(host).post(path).delay(1000).reply(200, embeddings(1));

    const result = await gateway.embed(["one"], { timeoutMs: 50 });

    assertFailure(result);
    expect(result.error.statusCode).toBe(503);
  });

  it("leaves a request that is cancelled, and does not repeat it", async () => {
    const error = vi.spyOn(Logger.prototype, "error").mockReturnValue(undefined);
    nock(host).post(path).reply(503);
    const second = nock(host).post(path).reply(200, embeddings(1));
    const cancel = new AbortController();

    const embedding = gateway.embed(["one"], { signal: cancel.signal });
    setTimeout(() => cancel.abort(), 100);

    assertFailure(await embedding);
    assertFailure(await gateway.embed(["one"], { signal: cancel.signal }));
    expect(second.isDone()).toBe(false);
    expect(error).toHaveBeenCalledTimes(0);
  });

  it.each([
    ["too few embeddings", embeddings(1)],
    ["embeddings of the wrong size", { data: [0, 1].map((index) => ({ index, embedding: [1] })) }],
    ["something else", { message: "hello" }],
  ])("refuses %s", async (_name, body) => {
    nock(host).post(path).reply(200, body);

    assertFailure(await gateway.embed(["one", "two"]));
  });

  it("logs neither the text nor the token when a request fails", async () => {
    const error = vi.spyOn(Logger.prototype, "error").mockReturnValue(undefined);
    nock(host).post(path).reply(400, { message: "bad input: private question" });

    await gateway.embed(["private question"]);

    const logged = JSON.stringify(error.mock.calls);
    expect(logged).toContain("Gateway request failed");
    expect(logged).not.toContain("private question");
    expect(logged).not.toContain("mock-token");
  });
});
