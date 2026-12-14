import { createHash } from "node:crypto";

import { success } from "../../../common/utils/fp-utils";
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
