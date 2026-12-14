import { Logger } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";
import { createHash } from "node:crypto";

import { contract } from "@repo/api/contract";
import { zMacroExecutionResponse } from "@repo/api/domains/macro/macro.schema";
import { macros } from "@repo/database";

import { success } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import type { LambdaPort } from "../core/ports/lambda.port";
import { LAMBDA_PORT } from "../core/ports/lambda.port";
import { MacroRepository } from "../core/repositories/macro.repository";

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
    const lookup = vi.spyOn(app.module.get(MacroRepository), "findScriptById");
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
    expect(lookup).not.toHaveBeenCalled();
    expect(await app.database.select({ id: macros.id }).from(macros)).toEqual([]);
    await app
      .post(app.resolveOrpcPath(contract.macros.executeMacro, { id: result.macro_id }))
      .withAuth(userId)
      .send({ data: {} })
      .expect(StatusCodes.NOT_FOUND);
  });

  it("requires authentication", async () => {
    await post().send(body).expect(StatusCodes.UNAUTHORIZED);
    expect(sandbox.invoke).not.toHaveBeenCalled();
  });

  it.each([{ language: "ruby" }, { timeout: 61 }, { code: "/w==" }, { code: "?" }])(
    "rejects %j before invocation",
    async (invalid) => {
      await post()
        .withAuth(userId)
        .send({ ...body, ...invalid })
        .expect(StatusCodes.BAD_REQUEST);
      expect(sandbox.invoke).not.toHaveBeenCalled();
    },
  );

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

  it("refuses source that exceeds the invocation limit before calling the sandbox", async () => {
    const response = await post()
      .withAuth(userId)
      .send({ ...body, code: Buffer.alloc(5 * 1024 * 1024, "a").toString("base64") })
      .expect(StatusCodes.REQUEST_TOO_LONG);
    expect(response.body).toMatchObject({
      code: "PAYLOAD_TOO_LARGE",
      message: "Macro payload exceeds the 6 MiB sandbox limit",
    });
    expect(sandbox.invoke).not.toHaveBeenCalled();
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

  it("uses the shared 10 MiB JSON body limit", async () => {
    await post()
      .withAuth(userId)
      .send({ ...body, code: "a".repeat(10 * 1024 * 1024) })
      .expect(StatusCodes.REQUEST_TOO_LONG);
    expect(sandbox.invoke).not.toHaveBeenCalled();
  });
});
