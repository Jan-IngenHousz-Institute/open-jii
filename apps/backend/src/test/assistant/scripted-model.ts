import { AnswerModelError } from "../../assistant/core/ports/answer-model.port";
import type { AnswerChunk, AnswerRequest } from "../../assistant/core/ports/answer-model.port";
import { DatabricksResponsesService } from "../../common/modules/databricks/services/gateway/responses.service";
import type { TestHarness } from "../test-harness";

type Step = AnswerChunk | Error | "end";

/** One call to the model, which says something only when the test tells it to. */
export class ScriptedCall {
  private readonly steps: Step[] = [];
  private wake: () => void = () => undefined;

  constructor(readonly request: AnswerRequest) {}

  say(text: string): this {
    return this.add({ type: "text", text });
  }

  report(inputTokens: number, cachedInputTokens: number, outputTokens: number): this {
    return this.add({
      type: "usage",
      usage: { inputTokens, cachedInputTokens, outputTokens },
    });
  }

  end(): this {
    return this.add("end");
  }

  fail(error: Error): this {
    return this.add(error);
  }

  async *run(): AsyncGenerator<AnswerChunk> {
    const { signal } = this.request;
    for (;;) {
      if (signal.aborted) throw new Error("Aborted");
      const step = this.steps.shift();
      if (step === "end") return;
      if (step instanceof Error) throw step;
      if (step) {
        yield step;
        continue;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
  }

  private add(step: Step): this {
    this.steps.push(step);
    this.wake();
    return this;
  }
}

/**
 * Replaces the model of every given app. Only a call that may be sent counts, as at the provider.
 * `script` prepares each call as it arrives.
 */
export function useScriptedModel(
  apps: TestHarness[],
  script: (call: ScriptedCall) => unknown = () => undefined,
) {
  const calls: ScriptedCall[] = [];
  for (const app of apps) {
    vi.spyOn(app.module.get(DatabricksResponsesService), "answer").mockImplementation(
      async function* (request) {
        if (!(await request.confirmSend())) throw new AnswerModelError("provider_error");
        const call = new ScriptedCall(request);
        calls.push(call);
        script(call);
        yield* call.run();
      },
    );
  }
  return calls;
}
