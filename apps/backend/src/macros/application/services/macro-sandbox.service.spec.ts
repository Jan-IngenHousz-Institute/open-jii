import { Logger } from "@nestjs/common";
import { createHash } from "node:crypto";

import { ErrorCodes } from "../../../common/utils/error-codes";
import { AppError, failure, success } from "../../../common/utils/fp-utils";
import type { MacroScript } from "../../core/models/macro.model";
import type { LambdaPort } from "../../core/ports/lambda.port";
import { MacroSandboxService } from "./macro-sandbox.service";

const source = 'output["value"] = json["light_value"]';
const macro: MacroScript = {
  id: "macro",
  name: "Light",
  language: "python",
  code: Buffer.from(source).toString("base64"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};
const revision = {
  codeHash: createHash("sha256").update(source).digest("hex"),
  updatedAt: "2026-01-01T00:00:00.000Z",
};

function setup() {
  const lambda: LambdaPort = {
    invokeLambda: vi.fn(),
    getFunctionNameForLanguage: () => "test-python",
  };
  return { sandbox: new MacroSandboxService(lambda), invoke: vi.spyOn(lambda, "invokeLambda") };
}

describe("MacroSandboxService", () => {
  it("logs the failed stage without copying exception or cause text", async () => {
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const sandbox = new MacroSandboxService({
      getFunctionNameForLanguage: () => {
        throw new Error("No Lambda function configured for language: r", {
          cause: new Error("Missing configuration"),
        });
      },
      invokeLambda: vi.fn(),
    });
    const run = await sandbox.run(
      { ...macro, language: "r" },
      macro.id,
      [{ id: "sample", data: { light: 23 } }],
      10,
    );
    expect(run.dispatchAttempted).toBe(false);
    expect(run.results[0]).toMatchObject({
      success: false,
      errorKind: "invocation_failed",
      message: "Could not invoke the macro sandbox",
    });
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "Lambda invocation failed",
        macroId: macro.id,
        language: "r",
        stage: "configuration",
        cause: "Unexpected Lambda error",
      }),
    );
  });

  it("keeps malformed responses, arbitrary codes and causes out of logs and results", async () => {
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const { sandbox, invoke } = setup();
    const marker = "ROW_MARKER";
    const run = () => sandbox.run(macro, macro.id, [{ id: "sample", data: {} }], 10);
    try {
      JSON.parse(marker);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      expect(error.message).toContain(marker);
      invoke.mockResolvedValueOnce(
        failure(AppError.internal(error.message, ErrorCodes.AWS_OPERATION_FAILED)),
      );
      const transport = await run();
      expect(transport.results[0].error).toBe("Could not reach the macro sandbox");
      invoke.mockRejectedValueOnce(new Error(marker, { cause: error }));
      const thrown = await run();
      expect(thrown.dispatchAttempted).toBe(true);
      invoke.mockResolvedValueOnce(failure(AppError.internal(marker, marker)));
      const unknown = await run();
      invoke.mockResolvedValueOnce(
        failure(AppError.internal(marker, ErrorCodes.AWS_LAMBDA_DECODE_FAILED)),
      );
      const decode = await run();
      expect(decode.results[0].message).toBe("The macro sandbox returned an unreadable response");
      expect(JSON.stringify([transport, thrown, unknown, decode])).not.toContain(marker);
    }
    expect(log).toHaveBeenCalledTimes(4);
    expect(log.mock.calls[3]?.[0]).toMatchObject({
      stage: "decoding",
      errorCode: ErrorCodes.AWS_LAMBDA_DECODE_FAILED,
    });
    expect(log.mock.calls[0]?.[0]).toMatchObject({
      stage: "invocation",
      errorCode: ErrorCodes.AWS_OPERATION_FAILED,
    });
    expect(log.mock.calls[1]?.[0]).toMatchObject({ cause: "Could not decode Lambda response" });
    expect(JSON.stringify(log.mock.calls)).not.toContain(marker);
  });

  it("logs transport failures, schema issues and handler errors without payloads", async () => {
    const log = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const { sandbox, invoke } = setup();
    const data = { reading: "private input" };
    const run = () => sandbox.run(macro, macro.id, [{ id: "sample", data }], 10);
    invoke.mockResolvedValueOnce(failure(AppError.internal("Transport unavailable")));
    await run();
    expect(log.mock.calls[0]?.[0]).toMatchObject({
      msg: "Lambda invocation failed",
      stage: "invocation",
      errorCode: ErrorCodes.MACRO_EXECUTION_FAILED,
    });
    invoke.mockResolvedValueOnce(
      success({ statusCode: 200, payload: { status: data.reading, results: [] } }),
    );
    await run();
    expect(log.mock.calls[1]?.[0]).toMatchObject({
      msg: "Invalid Lambda response payload",
      issues: [{ code: "invalid_value", path: ["status"] }],
    });
    invoke.mockResolvedValueOnce(
      success({
        statusCode: 200,
        payload: {
          status: "error",
          results: [],
          errors: [source, data.reading],
          errorKind: "runtime_error",
        },
      }),
    );
    await run();
    expect(log.mock.calls[2]?.[0]).toMatchObject({
      msg: "Lambda execution returned error status",
      errorKind: "runtime_error",
      errorCount: 2,
    });
    const logs = JSON.stringify(log.mock.calls);
    expect(logs).not.toContain(macro.code);
    expect(logs).not.toContain("light_value");
    expect(logs).not.toContain(data.reading);
  });

  it("handles an empty saved input locally even when its context exceeds the dispatch limit", async () => {
    const { sandbox, invoke } = setup();
    const context = { notes: "x".repeat(6 * 1024 * 1024 + 1) };
    const run = await sandbox.run(
      macro,
      macro.id,
      [{ id: "empty", data: { sample: [] }, context }],
      10,
    );
    expect(run.results[0]).toMatchObject({ success: false, errorKind: "missing_input" });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("provides a message for an error with no text", async () => {
    const { sandbox, invoke } = setup();
    invoke.mockResolvedValue(
      success({
        statusCode: 200,
        payload: { status: "success", results: [{ id: "row", success: false, error: "" }] },
      }),
    );
    const run = await sandbox.run(macro, macro.id, [{ id: "row", data: {} }], 10);
    expect(run.results[0]).toMatchObject({
      error: "Macro execution failed",
      message: "Macro execution failed",
    });
  });

  it("keeps revisions and input keys positional and never guesses a key from text", async () => {
    const { sandbox, invoke } = setup();
    const id = "dup";
    const error = "KeyError: 'light_value'";
    invoke.mockResolvedValue(
      success({
        statusCode: 200,
        payload: {
          status: "success",
          results: [
            { id, success: false, error },
            { id, success: false, error, errorKind: "missing_input", missingKey: "light_value" },
            { id, success: true, output: [] },
            { id, success: true, output: {} },
          ],
        },
      }),
    );
    const data = [{ a: 1 }, { sample: [] }, { sample: [{ light: 23 }] }, [], {}];
    const { results } = await sandbox.run(
      macro,
      macro.id,
      data.map((value) => ({ id, data: value })),
      8,
    );
    for (const result of results) expect(result).toMatchObject(revision);
    expect(results[0]).toMatchObject({
      errorKind: "runtime_error",
      message: error,
      availableInputKeys: ["a"],
    });
    expect(results[0].missingKey).toBeUndefined();
    expect(results[1].error).toContain("empty-envelope");
    expect(results[1].availableInputKeys).toBeUndefined();
    expect(results[2]).toMatchObject({
      errorKind: "missing_input",
      missingKey: "light_value",
      availableInputKeys: ["light"],
    });
    expect(results[3].errorKind).toBe("invalid_output");
    expect(results[3].availableInputKeys).toBeUndefined();
    expect(results[4]).toMatchObject({ success: true, output: {} });
  });

  it.each([
    ["Execution timed out", "timeout"],
    ["Wrapper returned no output", "invocation_failed"],
  ])("returns the selected revision for %s", async (message, errorKind) => {
    const { sandbox, invoke } = setup();
    invoke.mockResolvedValue(
      success({
        statusCode: 200,
        payload: {
          status: "error",
          results: [],
          errors: [message],
        },
      }),
    );
    const run = await sandbox.run(macro, macro.id, [{ id: "item", data: {} }], 10);
    expect(run.results[0]).toMatchObject({
      ...revision,
      success: false,
      errorKind,
      message,
      error: message,
    });
  });
});
