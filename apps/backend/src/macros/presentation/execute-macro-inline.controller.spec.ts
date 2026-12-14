import { Logger } from "@nestjs/common";
import { ThrottlerStorage } from "@nestjs/throttler";
import { StatusCodes } from "http-status-codes";
import { createHash } from "node:crypto";

import { contract } from "@repo/api/contract";
import { zMacroExecutionResponse } from "@repo/api/domains/macro/macro.schema";
import type * as AuthServer from "@repo/auth/server";
import { macros } from "@repo/database";

import { success } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import type { LambdaPort } from "../core/ports/lambda.port";
import { LAMBDA_PORT } from "../core/ports/lambda.port";

describe("executeMacroInline", () => {
  const app = TestHarness.App;
  const source = 'output["µmol"] = json["light"]';
  const codeHash = createHash("sha256").update(source).digest("hex");
  const body = {
    language: "python",
    code: Buffer.from(source).toString("base64"),
    data: { light: 23 },
    context: { sample: { answer: "A" } },
  };
  const post = () => app.post(app.resolveOrpcPath(contract.macros.executeMacroInline));
  let userId: string;
  let sandbox: ReturnType<typeof mockSandbox>;

  function mockSandbox() {
    const lambda = app.module.get<LambdaPort>(LAMBDA_PORT);
    const resolve = vi.spyOn(lambda, "getFunctionNameForLanguage").mockReturnValue("test-python");
    const invoke = vi.spyOn(lambda, "invokeLambda").mockResolvedValue(
      success({
        statusCode: 200,
        payload: {
          status: "success",
          results: [{ id: "single", success: true, output: { µmol: 23 } }],
        },
      }),
    );
    return { resolve, invoke };
  }

  beforeAll(async () => {
    await app.setup({ mock: { AnalyticsAdapter: true }, useProductionBodyParser: true });
  });
  beforeEach(async () => {
    await app.beforeEach();
    userId = await app.createTestUser({});
    sandbox = mockSandbox();
  });
  afterEach(() => app.afterEach());
  afterAll(() => app.teardown());

  it("runs supplied source and context without loading or saving a macro", async () => {
    const log = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    const response = await post().withAuth(userId).send(body).expect(StatusCodes.OK);
    const result = zMacroExecutionResponse.parse(response.body);
    expect(result).toMatchObject({
      codeSource: "inline",
      codeHash,
      success: true,
      output: { µmol: 23 },
    });
    expect(response.body).not.toHaveProperty("updatedAt");
    expect(sandbox.resolve).toHaveBeenCalledWith(body.language);
    expect(sandbox.invoke).toHaveBeenCalledWith("test-python", {
      items: [{ id: "single", data: body.data, context: body.context }],
      script: body.code,
      timeout: 30,
    });
    expect(log).toHaveBeenCalledExactlyOnceWith({
      msg: "Inline macro run",
      dispatchAttempted: true,
      operation: "executeMacroInline",
      userId,
      language: body.language,
      codeHash,
      decodedBytes: Buffer.byteLength(source),
    });
    expect(await app.database.select({ id: macros.id }).from(macros)).toEqual([]);
    await app
      .post(app.resolveOrpcPath(contract.macros.executeMacro, { id: result.macro_id }))
      .withAuth(userId)
      .send({ data: {} })
      .expect(StatusCodes.NOT_FOUND);
  });

  it("shares the request limit across a researcher's cookie and personal API key", async () => {
    const { auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server");
    const email = `${crypto.randomUUID()}@example.com`;
    const id = await app.createTestUser({ email, emailVerified: true });
    const otp = await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
    const { headers } = await auth.api.signInEmailOTP({
      body: { email, otp },
      returnHeaders: true,
    });
    const cookie = headers
      .getSetCookie()
      .map((entry) => entry.split(";", 1)[0])
      .join("; ");
    const { key } = await auth.api.createApiKey({ body: { name: "Inline run", userId: id } });
    app.sessionLookup.mockImplementation((options) => auth.api.getSession(options));

    const storage = app.module.get<ThrottlerStorage>(ThrottlerStorage);
    const increment = vi.spyOn(storage, "increment");
    await post().set("x-api-key", key).send(body).expect(StatusCodes.OK);
    const bucket = increment.mock.lastCall;
    if (!bucket) throw new Error("Missing inline throttle bucket");
    expect(bucket.slice(1, 3)).toEqual([60_000, 600]);
    // Replay the guard’s increment arguments to reach the limit without 600 HTTP calls.
    for (let i = 1; i < 599; i++) await storage.increment(...bucket);
    await post().set("Cookie", cookie).send(body).expect(StatusCodes.OK);
    await post().set("Cookie", cookie).send(body).expect(StatusCodes.TOO_MANY_REQUESTS);
    await post().set("x-api-key", key).send(body).expect(StatusCodes.TOO_MANY_REQUESTS);
    expect(sandbox.invoke).toHaveBeenCalledTimes(2);
    await post().withAuth(userId).send(body).expect(StatusCodes.OK);
  });

  it("limits simultaneous invocations by user and releases slots on failure", async () => {
    const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const hold = async (): Promise<never> => {
      await gate;
      throw new Error("Sandbox unavailable");
    };
    sandbox.invoke.mockImplementationOnce(hold).mockImplementationOnce(hold);
    const runs = Promise.all([
      post().withAuth(userId).send(body),
      post().withAuth(userId).send(body),
    ]);
    try {
      await vi.waitFor(() => expect(sandbox.invoke).toHaveBeenCalledTimes(2));
      await post().withAuth(userId).send(body).expect(StatusCodes.TOO_MANY_REQUESTS);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ errorCode: "TOO_MANY_REQUESTS", details: { userId } }),
      );
      expect(sandbox.invoke).toHaveBeenCalledTimes(2);
      await post()
        .withAuth(await app.createTestUser({}))
        .send(body)
        .expect(StatusCodes.OK);
    } finally {
      release();
      await runs;
    }
    await post().withAuth(userId).send(body).expect(StatusCodes.OK);
  });

  it("requires authentication", async () => {
    await post().send(body).expect(StatusCodes.UNAUTHORIZED);
    expect(sandbox.invoke).not.toHaveBeenCalled();
  });

  it.each([
    { language: "ruby" },
    { timeout: 61 },
    { code: "/w==" },
    { code: "?" },
    { code: "YR==" },
  ])("rejects %j before invocation", async (invalid) => {
    await post()
      .withAuth(userId)
      .send({ ...body, ...invalid })
      .expect(StatusCodes.BAD_REQUEST);
    expect(sandbox.invoke).not.toHaveBeenCalled();
  });

  it("keeps the inline revision on a sandbox timeout", async () => {
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    sandbox.invoke.mockResolvedValue(
      success({
        statusCode: 200,
        payload: { status: "error", results: [], errors: ["Execution timed out"] },
      }),
    );
    const response = await post()
      .withAuth(userId)
      .send({ ...body, timeout: 1 })
      .expect(StatusCodes.OK);
    expect(sandbox.invoke).toHaveBeenCalledWith(
      "test-python",
      expect.objectContaining({ timeout: 1 }),
    );
    expect(response.body).toMatchObject({
      success: false,
      errorKind: "timeout",
      codeSource: "inline",
      codeHash,
      message: "Execution timed out",
    });
    expect(response.body).not.toHaveProperty("updatedAt");
    const result = zMacroExecutionResponse.parse(response.body);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ macroId: "inline" }));
    expect(JSON.stringify(log.mock.calls)).not.toContain(result.macro_id);
  });

  it("accepts exactly 1 MiB of UTF-8 bytes and rejects one more before dispatch", async () => {
    const source = "µ".repeat(512 * 1024);
    await post()
      .withAuth(userId)
      .send({ ...body, code: Buffer.from(source).toString("base64") })
      .expect(StatusCodes.OK);
    await post()
      .withAuth(userId)
      .send({ ...body, code: Buffer.from(source + "a").toString("base64") })
      .expect(StatusCodes.BAD_REQUEST);
    expect(sandbox.invoke).toHaveBeenCalledTimes(1);
  });

  it("rejects an oversized invocation after restoring context", async () => {
    const response = await post()
      .withAuth(userId)
      .send({
        ...body,
        data: { trace: "x".repeat(3 * 1024 * 1024) },
        context: { baseline: { $macroInput: true } },
      })
      .expect(StatusCodes.REQUEST_TOO_LONG);
    expect(response.body).toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    expect(sandbox.invoke).not.toHaveBeenCalled();
  });

  it("keeps an empty measurement within the size limit as a local input failure", async () => {
    const log = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    const response = await post()
      .withAuth(userId)
      .send({ ...body, data: { sample: [] } })
      .expect(StatusCodes.OK);
    expect(response.body).toMatchObject({
      success: false,
      codeSource: "inline",
      errorKind: "missing_input",
    });
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "executeMacroInline", dispatchAttempted: false }),
    );
    expect(sandbox.invoke).not.toHaveBeenCalled();
  });

  it("rejects oversized context even when the measurement envelope is empty", async () => {
    const response = await post()
      .withAuth(userId)
      .send({
        ...body,
        data: { sample: [] },
        context: { baseline: { trace: "x".repeat(6 * 1024 * 1024) } },
      })
      .expect(StatusCodes.REQUEST_TOO_LONG);
    expect(response.body).toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    expect(sandbox.invoke).not.toHaveBeenCalled();
  });

  it("uses the shared 10 MiB JSON body limit", async () => {
    await post()
      .withAuth(userId)
      .send({ ...body, code: "a".repeat(10 * 1024 * 1024) })
      .expect(StatusCodes.REQUEST_TOO_LONG);
    expect(sandbox.invoke).not.toHaveBeenCalled();
  });
});
