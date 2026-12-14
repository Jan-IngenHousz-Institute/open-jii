import { faker } from "@faker-js/faker";
import { Logger } from "@nestjs/common";
import { createCache } from "cache-manager";
import { createHash } from "node:crypto";

import { CacheAdapter } from "../../../../common/modules/cache/cache.adapter";
import {
  assertFailure,
  assertSuccess,
  success,
  failure,
  AppError,
} from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import type { CreateMacroDto } from "../../../core/models/macro.model";
import type { CachePort } from "../../../core/ports/cache.port";
import { CACHE_PORT } from "../../../core/ports/cache.port";
import type { LambdaPort } from "../../../core/ports/lambda.port";
import { LAMBDA_PORT } from "../../../core/ports/lambda.port";
import { MacroRepository } from "../../../core/repositories/macro.repository";
import { ExecuteMacroBatchUseCase } from "../execute-macro-batch/execute-macro-batch";
import { ExecuteMacroUseCase } from "./execute-macro";

describe("ExecuteMacroUseCase", () => {
  const testApp = TestHarness.App;
  let testUserId: string;
  let useCase: ExecuteMacroUseCase;
  let macroRepository: MacroRepository;
  let lambdaPort: LambdaPort;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
    useCase = testApp.module.get(ExecuteMacroUseCase);
    macroRepository = testApp.module.get(MacroRepository);
    lambdaPort = testApp.module.get(LAMBDA_PORT);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function createTestMacro(
    overrides: Partial<CreateMacroDto> = {},
  ): Promise<{ id: string; name: string; language: "python" | "r" | "javascript" }> {
    const macroData: CreateMacroDto = {
      name: overrides.name ?? `Macro_${faker.string.alphanumeric(8)}`,
      description: "Test macro",
      language: overrides.language ?? "python",
      code: "b3V0cHV0WyJyZXN1bHQiXSA9IDE=", // base64 encoded script
      ...overrides,
    };
    const result = await macroRepository.create(macroData, testUserId);
    assertSuccess(result);
    const macro = result.value[0];
    return { id: macro.id, name: macro.name, language: macro.language };
  }

  describe("successful execution", () => {
    it("should execute a macro with a single data point and return the result", async () => {
      const macro = await createTestMacro({ language: "python" });

      vi.spyOn(lambdaPort, "invokeLambda").mockResolvedValue(
        success({
          statusCode: 200,
          payload: {
            status: "success",
            results: [{ id: "single", success: true, output: { result: 42 } }],
          },
        }),
      );
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue(
        "test-macro-sandbox-python",
      );

      const result = await useCase.execute(macro.id, {
        data: { trace_1: [1, 2, 3] },
      });

      assertSuccess(result);
      expect(result.value).toMatchObject({
        macro_id: macro.id,
        success: true,
        output: { result: 42 },
      });
    });

    it("should pass timeout to Lambda payload", async () => {
      const macro = await createTestMacro();

      const invokeSpy = vi.spyOn(lambdaPort, "invokeLambda").mockResolvedValue(
        success({
          statusCode: 200,
          payload: {
            status: "success",
            results: [{ id: "single", success: true, output: {} }],
          },
        }),
      );
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      await useCase.execute(macro.id, {
        data: { x: 1 },
        timeout: 15,
      });

      expect(invokeSpy).toHaveBeenCalledWith("test-fn", expect.objectContaining({ timeout: 15 }));
    });

    it("should use default timeout of 30 when not specified", async () => {
      const macro = await createTestMacro();

      const invokeSpy = vi.spyOn(lambdaPort, "invokeLambda").mockResolvedValue(
        success({
          statusCode: 200,
          payload: {
            status: "success",
            results: [{ id: "single", success: true, output: {} }],
          },
        }),
      );
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      await useCase.execute(macro.id, { data: {} });

      expect(invokeSpy).toHaveBeenCalledWith("test-fn", expect.objectContaining({ timeout: 30 }));
    });

    it("should resolve the correct Lambda function for the macro language", async () => {
      const macro = await createTestMacro({ language: "javascript" });

      vi.spyOn(lambdaPort, "invokeLambda").mockResolvedValue(
        success({
          statusCode: 200,
          payload: {
            status: "success",
            results: [{ id: "single", success: true, output: {} }],
          },
        }),
      );
      const getFnSpy = vi
        .spyOn(lambdaPort, "getFunctionNameForLanguage")
        .mockReturnValue("test-macro-sandbox-javascript");

      await useCase.execute(macro.id, { data: { x: 1 } });

      expect(getFnSpy).toHaveBeenCalledWith("javascript");
    });
  });

  describe("macro not found", () => {
    it("should return failure when macro_id does not exist", async () => {
      const fakeMacroId = faker.string.uuid();

      const result = await useCase.execute(fakeMacroId, {
        data: { x: 1 },
      });

      assertFailure(result);
      expect(result.error.message).toContain("Macro not found");
    });

    it("should return failure when findScriptById fails", async () => {
      vi.spyOn(macroRepository, "findScriptById").mockResolvedValue(
        failure(AppError.internal("Database connection lost")),
      );

      const result = await useCase.execute(faker.string.uuid(), { data: {} });

      assertFailure(result);
      expect(result.error.message).toBe("Failed to fetch macro script");
    });
  });

  describe("Lambda errors", () => {
    it("should return success with error details when Lambda invocation fails", async () => {
      const macro = await createTestMacro();

      vi.spyOn(lambdaPort, "invokeLambda").mockResolvedValue(
        success({
          statusCode: 200,
          payload: {
            status: "error",
            results: [],
            errors: ["Script compilation failed"],
          },
        }),
      );
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      const result = await useCase.execute(macro.id, {
        data: { x: 1 },
      });

      assertSuccess(result);
      expect(result.value.success).toBe(false);
      expect(result.value.error).toContain("Script compilation failed");
    });

    it("should use fallback error message when Lambda error status has no errors array", async () => {
      const macro = await createTestMacro();

      vi.spyOn(lambdaPort, "invokeLambda").mockResolvedValue(
        success({
          statusCode: 200,
          payload: {
            status: "error",
            results: [],
          },
        }),
      );
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      const result = await useCase.execute(macro.id, { data: {} });

      assertSuccess(result);
      expect(result.value.success).toBe(false);
      expect(result.value.error).toBe("Lambda execution failed");
    });

    it("should return success with error message when invokeLambda returns a failure Result", async () => {
      const macro = await createTestMacro();

      vi.spyOn(lambdaPort, "invokeLambda").mockResolvedValue(
        failure(AppError.internal("Lambda connection timeout")),
      );
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      const result = await useCase.execute(macro.id, { data: { x: 1 } });

      assertSuccess(result);
      expect(result.value.success).toBe(false);
      expect(result.value.error).toBe("Lambda connection timeout");
    });

    it("should return success with error when Lambda returns empty results array", async () => {
      const macro = await createTestMacro();

      vi.spyOn(lambdaPort, "invokeLambda").mockResolvedValue(
        success({
          statusCode: 200,
          payload: {
            status: "success",
            results: [],
          },
        }),
      );
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      const result = await useCase.execute(macro.id, { data: {} });

      assertSuccess(result);
      expect(result.value.success).toBe(false);
      expect(result.value.error).toBe("No result returned from Lambda");
    });
  });

  it("uses the committed revision for single and batch runs on another task after an update or delete", async () => {
    const cacheA = new CacheAdapter(createCache(), { prefix: "macro:", ttlMs: 300_000 });
    const writer = new MacroRepository(testApp.database, cacheA);
    const cacheB = testApp.module.get<CachePort>(CACHE_PORT);
    const batch = testApp.module.get(ExecuteMacroBatchUseCase);
    const source = 'output["value"] = json["light_value"]';
    const created = await writer.create(
      { name: "Light", language: "python", code: Buffer.from(source).toString("base64") },
      testUserId,
    );
    assertSuccess(created);
    const original = created.value[0];
    const { id } = original;
    await cacheB.tryCache(id, () => Promise.resolve(original));

    const data = { sample: [{ light: 23 }] };
    const runBoth = async () => {
      const single = await useCase.execute(id, { data });
      const many = await batch.execute({ items: [{ id: "single", macro_id: id, data }] });
      assertSuccess(many);
      return { single, item: many.value.results[0] };
    };

    vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");
    const invoke = vi.spyOn(lambdaPort, "invokeLambda");
    const message = "KeyError: 'light_value'";
    invoke.mockResolvedValue(
      success({
        statusCode: 200,
        payload: {
          status: "success",
          results: [
            {
              id: "single",
              success: false,
              error: message,
              errorKind: "missing_input",
              missingKey: "light_value",
            },
          ],
        },
      }),
    );
    const failed = await runBoth();
    assertSuccess(failed.single);
    const expected = {
      macro_id: id,
      success: false,
      error: message,
      message,
      errorKind: "missing_input",
      missingKey: "light_value",
      availableInputKeys: ["light"],
      codeHash: createHash("sha256").update(source).digest("hex"),
      updatedAt: original.updatedAt.toISOString(),
    };
    expect(failed.single.value).toEqual(expected);
    expect(failed.item).toEqual({ ...expected, id: "single" });

    const fixed = 'output["value"] = json["light"]';
    const code = Buffer.from(fixed).toString("base64");
    const updated = await writer.update(id, { code });
    assertSuccess(updated);
    invoke.mockClear();
    invoke.mockResolvedValue(
      success({
        statusCode: 200,
        payload: {
          status: "success",
          results: [{ id: "single", success: true, output: { value: 23 } }],
        },
      }),
    );
    const rerun = await runBoth();
    assertSuccess(rerun.single);
    const corrected = {
      macro_id: id,
      success: true,
      output: { value: 23 },
      codeHash: createHash("sha256").update(fixed).digest("hex"),
      updatedAt: updated.value[0].updatedAt.toISOString(),
    };
    expect(rerun.single.value).toEqual(corrected);
    expect(rerun.item).toEqual({ ...corrected, id: "single" });
    expect(invoke).toHaveBeenCalledTimes(2);
    for (const [, payload] of invoke.mock.calls) {
      expect(payload).toMatchObject({
        script: code,
        items: [{ id: "single", data: { light: 23 } }],
      });
    }

    assertSuccess(await writer.delete(id));
    invoke.mockClear();
    const deleted = await runBoth();
    assertFailure(deleted.single);
    expect(deleted.single.error.message).toContain("Macro not found");
    expect(deleted.item.success).toBe(false);
    expect(deleted.item.error).toContain("Macro not found");
    expect(deleted.item.codeHash).toBeUndefined();
    expect(invoke).not.toHaveBeenCalled();
    expect(await cacheB.tryCache(id, () => Promise.resolve(null))).toEqual(original);
  });

  describe("canonical input normalization", () => {
    function mockOkLambda() {
      return vi.spyOn(lambdaPort, "invokeLambda").mockResolvedValue(
        success({
          statusCode: 200,
          payload: {
            status: "success",
            results: [{ id: "single", success: true, output: { ok: true } }],
          },
        }),
      );
    }

    it("unwraps a { sample: [measurement] } envelope", async () => {
      const macro = await createTestMacro();
      const measurement = { phi2: 0.8, trace_1: [1, 2, 3] };
      const invokeSpy = mockOkLambda();
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      await useCase.execute(macro.id, { data: { sample: [measurement] } });

      expect(invokeSpy).toHaveBeenCalledWith(
        "test-fn",
        expect.objectContaining({
          items: [expect.objectContaining({ id: "single", data: measurement })],
        }),
      );
    });

    it("passes a top-level array through unchanged", async () => {
      const macro = await createTestMacro();
      const measurement = { phi2: 0.5 };
      const data = [measurement, { phi2: 0.1 }];
      const invokeSpy = mockOkLambda();
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      await useCase.execute(macro.id, { data });

      expect(invokeSpy).toHaveBeenCalledWith(
        "test-fn",
        expect.objectContaining({
          items: [expect.objectContaining({ data })],
        }),
      );
    });

    it("passes a direct measurement object through unchanged", async () => {
      const macro = await createTestMacro();
      const measurement = { phi2: 0.9, note: "direct" };
      const invokeSpy = mockOkLambda();
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      await useCase.execute(macro.id, { data: measurement });

      expect(invokeSpy).toHaveBeenCalledWith(
        "test-fn",
        expect.objectContaining({
          items: [expect.objectContaining({ data: measurement })],
        }),
      );
    });

    it("passes scalar values in a top-level array through unchanged", async () => {
      const macro = await createTestMacro();
      const data = [42, 43];
      const invokeSpy = mockOkLambda();
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      await useCase.execute(macro.id, { data });

      expect(invokeSpy).toHaveBeenCalledWith(
        "test-fn",
        expect.objectContaining({
          items: [expect.objectContaining({ data })],
        }),
      );
    });

    it("returns an empty-envelope failure without invoking Lambda for { sample: [] }", async () => {
      const macro = await createTestMacro();
      const invokeSpy = mockOkLambda();
      const getFnSpy = vi
        .spyOn(lambdaPort, "getFunctionNameForLanguage")
        .mockReturnValue("test-fn");

      const result = await useCase.execute(macro.id, { data: { sample: [] } });

      assertSuccess(result);
      expect(result.value.success).toBe(false);
      expect(result.value.error).toContain("empty-envelope");
      expect(invokeSpy).not.toHaveBeenCalled();
      expect(getFnSpy).not.toHaveBeenCalled();
    });

    it("invokes Lambda with a top-level [] unchanged", async () => {
      const macro = await createTestMacro();
      const invokeSpy = mockOkLambda();
      const getFnSpy = vi
        .spyOn(lambdaPort, "getFunctionNameForLanguage")
        .mockReturnValue("test-fn");

      const result = await useCase.execute(macro.id, { data: [] });

      assertSuccess(result);
      expect(result.value.success).toBe(true);
      expect(invokeSpy).toHaveBeenCalledWith(
        "test-fn",
        expect.objectContaining({ items: [expect.objectContaining({ data: [] })] }),
      );
      expect(getFnSpy).toHaveBeenCalledTimes(1);
    });

    it("logs a content-free warning when additional entries are discarded", async () => {
      const macro = await createTestMacro();
      const warnSpy = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      mockOkLambda();
      vi.spyOn(lambdaPort, "getFunctionNameForLanguage").mockReturnValue("test-fn");

      const measurement = { phi2: 0.8, secretField: "do-not-log" };
      await useCase.execute(macro.id, {
        data: { sample: [measurement, { phi2: 0.1 }, { phi2: 0.2 }] },
      });

      const warnCall = warnSpy.mock.calls.find(
        ([arg]) =>
          typeof arg === "object" &&
          arg !== null &&
          (arg as { warning?: string }).warning === "additional-items-discarded",
      );
      expect(warnCall).toBeDefined();
      expect(warnCall?.[0]).toMatchObject({
        warning: "additional-items-discarded",
        source: "sample-envelope",
        sourceCount: 3,
        discardedCount: 2,
        macroId: macro.id,
      });

      const serialized = JSON.stringify(warnSpy.mock.calls);
      expect(serialized).not.toContain("secretField");
      expect(serialized).not.toContain("phi2");
    });
  });
});
