import { AnswerModelError } from "../../assistant/core/ports/answer-model.port";
import type { AnswerRequest, DecisionRequest } from "../../assistant/core/ports/answer-model.port";
import { DatabricksResponsesService } from "../../common/modules/databricks/services/gateway/responses.service";
import type { TestHarness } from "../test-harness";

type Step = Error | "end" | { text: string } | (() => unknown);

/** One call to the model, which says something only when the test tells it to. */
export class ScriptedCall {
  private readonly steps: Step[] = [];
  private wake: () => void = () => undefined;
  /** What the model read back from each tool, in order. */
  readonly results: Record<string, unknown>[] = [];

  constructor(readonly request: AnswerRequest) {}

  say(text: string): this {
    return this.add({ text });
  }

  /** Runs a tool between two calls to the provider. */
  use(name: string, input: unknown): this {
    return this.add(async () => {
      const tool = this.request.tools.find((known) => known.name === name);
      if (!tool) throw new Error(`No tool named ${name}`);
      const result = await tool.run(input);
      if (!(await this.request.confirmSend(result.length))) {
        throw new AnswerModelError("provider_error");
      }
      this.results.push(JSON.parse(result) as Record<string, unknown>);
    });
  }

  /** Runs something of the test's own between two steps. */
  meanwhile(work: () => unknown): this {
    return this.add(work);
  }

  report(inputTokens: number, cachedInputTokens: number, outputTokens: number): this {
    const usage = { inputTokens, cachedInputTokens, outputTokens };
    return this.add(() => this.request.onUsage(usage));
  }

  end(): this {
    return this.add("end");
  }

  fail(error: Error): this {
    return this.add(error);
  }

  async *run(): AsyncGenerator<string> {
    const { signal } = this.request;
    for (;;) {
      if (signal.aborted) throw new Error("Aborted");
      const step = this.steps.shift();
      if (step === "end") return;
      if (step instanceof Error) throw step;
      if (typeof step === "function") {
        await step();
        continue;
      }
      if (step) {
        yield step.text;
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
        const characters = request.messages.reduce((sum, { content }) => sum + content.length, 0);
        if (!(await request.confirmSend(characters))) throw new AnswerModelError("provider_error");
        const call = new ScriptedCall(request);
        calls.push(call);
        script(call);
        yield* call.run();
      },
    );
  }
  useScriptedCheck(apps, sayAsked);
  return calls;
}

/** What the check before a change reads. */
export interface CheckInput {
  chat: { message?: number; researcher?: string; openPage?: string; record?: object }[];
  change: Record<string, unknown>;
}

/** Finds that the newest message asks for the change. */
export function sayAsked({ chat }: CheckInput): unknown {
  const { message, researcher } = chat.findLast((entry) => entry.researcher) ?? {};
  return { message, words: researcher, problem: "none", sentence: "" };
}

/** Replaces the check before a change of every given app, and gives what it was asked. */
export function useScriptedCheck(
  apps: TestHarness[],
  reply: (input: CheckInput, request: DecisionRequest) => unknown,
) {
  const checks: { input: CheckInput; request: DecisionRequest }[] = [];
  for (const app of apps) {
    vi.spyOn(app.module.get(DatabricksResponsesService), "decide").mockImplementation(
      async (request) => {
        if (!(await request.confirmSend(request.input.length))) {
          throw new AnswerModelError("provider_error");
        }
        const input = JSON.parse(request.input) as CheckInput;
        checks.push({ input, request });
        return reply(input, request);
      },
    );
  }
  return checks;
}
