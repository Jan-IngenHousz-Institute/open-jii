import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { AgentFunction, AiModule, AiService } from "@nestjs/ai";
import { Test } from "@nestjs/testing";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

// Opt in explicitly. Never print provider exceptions, requests, responses or CLI output.
const report = (data) => process.stdout.write(JSON.stringify(data) + "\n");
const check = (ok) => {
  if (!ok) throw Error();
};
const limit = 1024;
const rates = { input: 2.199967, output: 10.999989 };
const price = (input, output) => (input * rates.input + output * rates.output) / 1e6;
const endpoints = ["databricks-gpt-6-2-sol", "databricks-claude-sonnet-5-5"];
let phase = "opt-in";
let committed = 0;
let measured = 0;

function credentials(reference) {
  phase = "sandbox verification";
  const cli = (...args) =>
    JSON.parse(
      execFileSync("databricks", [...args, "--profile", "sandbox", "-o", "json"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
  const host = cli("auth", "profiles", "--skip-validate").profiles.find(
    (x) => x.name === "sandbox",
  ).host;
  // Retain the evaluation launcher's exact workspace check without publishing the identifier.
  const launcher = readFileSync(resolve(reference, ".claude/smoke/paid.mjs"), "utf8");
  check(
    host.startsWith("https://") &&
      launcher.includes("if(host!==" + JSON.stringify(host) + ')throw Error("wrong sandbox")'),
  );
  phase = "sandbox CLI token unavailable or expired";
  const { access_token: apiKey, expiry } = cli("auth", "token");
  check(!expiry || Date.parse(expiry) > Date.now());
  check(typeof apiKey === "string" && apiKey.length > 0);
  return { host, apiKey };
}

async function probe(model, { host, apiKey }, persist) {
  const claude = model === "system.ai.claude-sonnet-5-5";
  class Fixture {
    sample({ plot }) {
      if (plot !== undefined && plot !== (2137 * 647) % 1009) throw Error();
      return { count: 37 };
    }
  }
  AgentFunction({
    name: "count_samples",
    ...(!claude && { inputSchema: z.object({ plot: z.number().int().optional() }) }),
    description: "Read the sample count for this experiment.",
  })(Fixture.prototype, "sample", Object.getOwnPropertyDescriptor(Fixture.prototype, "sample"));

  const baseURL = host + (claude ? "/ai-gateway/anthropic/v1" : "/ai-gateway/mlflow/v1");
  const tags = JSON.stringify({
    run: "nest-ai-" + Date.now(),
    model,
    task: "sample-count",
    turn: "1",
  });
  let requests = 0,
    settled = 0;
  let encrypted = [];
  let reservation = 0;
  const settings = {
    baseURL,
    headers: { "Databricks-Ai-Gateway-Request-Tags": tags },
    fetch: async (url, options) => {
      phase = "wire validation";
      const body = JSON.parse(options.body);
      check(url === baseURL + (claude ? "/messages" : "/responses") && body.model === model);
      check(new Headers(options.headers).get("Databricks-Ai-Gateway-Request-Tags") === tags);
      check(requests < 2 && settled === requests && !body.stream);
      check((claude ? body.max_tokens : body.max_output_tokens) === limit);
      check(body.tools.length === 1 && body.tools[0].name === "count_samples");
      if (!claude) {
        check(
          body.reasoning?.effort === "medium" &&
            body.store === false &&
            body.previous_response_id == null,
        );
        check(
          body.include.includes("reasoning.encrypted_content") &&
            body.parallel_tool_calls === false,
        );
        if (requests === 1) {
          phase = "encrypted reasoning replay";
          const carried = body.input
            .filter((x) => x.type === "reasoning" && x.encrypted_content)
            .map((x) => x.encrypted_content);
          check(encrypted.length > 0 && JSON.stringify(carried) === JSON.stringify(encrypted));
          report({ model, replayed: carried.length });
        }
      }
      phase = "budget precheck";
      // Bound the text-only fixture by serialized bytes plus provider framing headroom.
      const bytes = Buffer.byteLength(options.body);
      check(bytes <= 32768);
      reservation = price(bytes + 16384, limit);
      check(committed + reservation <= 1);
      persist(committed + reservation);
      requests++;
      phase = "gateway";
      const headers = new Headers(options.headers);
      headers.delete("x-api-key");
      headers.set("Authorization", "Bearer " + apiKey);
      const response = await fetch(url, {
        ...options,
        headers,
        body: JSON.stringify(body),
        redirect: "error",
      });
      report({ model, request: requests, status: response.status });
      if (response.status === 401) phase = "sandbox authentication expired or refused";
      check(response.ok);
      if (!claude && requests === 1) {
        const { output } = await response.clone().json();
        encrypted = output
          .filter((x) => x.type === "reasoning" && x.encrypted_content)
          .map((x) => x.encrypted_content);
        report({ model, returned: encrypted.length });
      }
      phase = "SDK response";
      return response;
    },
  };
  phase = "Nest bootstrap";
  const provider = claude
    ? createAnthropic({ ...settings, authToken: apiKey }).messages(model)
    : createOpenAI({ ...settings, apiKey }).responses(model);
  const app = await Test.createTestingModule({
    imports: [AiModule.forRoot({ models: { default: { model: provider, pricing: rates } } })],
    providers: [Fixture],
  })
    .setLogger(false)
    .compile();
  try {
    await app.init();
    phase = "generate";
    const result = await app.get(AiService).generateText({
      prompt: claude
        ? "Call count_samples exactly once. Then answer with the returned integer only."
        : "Calculate the plot number first: multiply 2137 by 647 and take the remainder modulo 1009. Check your arithmetic before using the tool. Call count_samples exactly once with this plot number. Answer only with the sample count returned.",
      tools: ["count_samples"],
      maxSteps: 2,
      maxOutputTokens: limit,
      retry: false,
      fallback: false,
      budget: { maxCost: 1 - committed },
      providerOptions: claude
        ? {
            anthropic: {
              disableParallelToolUse: true,
              effort: "medium",
              thinking: { type: "adaptive" },
            },
          }
        : {
            openai: {
              forceReasoning: true,
              reasoningEffort: "medium",
              store: false,
              include: ["reasoning.encrypted_content"],
              parallelToolCalls: false,
              strictJsonSchema: false,
            },
          },
      onUsage({ step, usage, cost }) {
        phase = "usage";
        const { inputTokens, outputTokens } = usage;
        if (
          ![inputTokens, outputTokens].every((n) => Number.isSafeInteger(n) && n > 0) ||
          step !== settled ||
          !Number.isFinite(cost) ||
          Math.abs(cost - price(inputTokens, outputTokens)) > 1e-12 ||
          cost > reservation
        )
          return;
        committed += cost;
        measured += cost;
        persist(committed);
        settled++;
        report({ model, step, inputTokens, outputTokens, usd: cost, measured, committed });
      },
    });
    phase = "tool result";
    check(requests === 2 && settled === 2 && result.toolResults.length === 1);
    check(result.toolResults[0].output?.count === 37 && result.text.trim() === "37");
    report({ model, verified: true });
  } finally {
    await app.close();
  }
}

async function main() {
  check(process.argv[2] === "--paid" && process.argv[3] && process.argv.length === 4);
  const reference = resolve(process.argv[3]);
  phase = "prices";
  const { candidates } = JSON.parse(
    readFileSync(
      resolve(reference, "docs/spikes/assistant-model-runtime/evaluation/models.json"),
      "utf8",
    ),
  );
  for (const model of endpoints)
    check(JSON.stringify(candidates[model].usdPerMillion) === JSON.stringify(Object.values(rates)));
  phase = "ledger";
  const ledger = execFileSync("git", ["rev-parse", "--git-path", "nest-ai-spike-usd"], {
    encoding: "utf8",
  }).trim();
  mkdirSync(ledger + ".lock");
  try {
    if (existsSync(ledger)) committed = JSON.parse(readFileSync(ledger, "utf8"));
    check(Number.isFinite(committed) && committed >= 0 && committed < 1);
    const persist = (total) => {
      writeFileSync(ledger + ".tmp", JSON.stringify(total));
      renameSync(ledger + ".tmp", ledger);
    };
    const sandbox = credentials(reference);
    for (const model of endpoints) {
      check(candidates[model].service === model.replace("databricks-", "system.ai."));
      await probe(candidates[model].service, sandbox, persist);
    }
    report({ verified: true, measured, committed });
  } finally {
    rmdirSync(ledger + ".lock");
  }
}

main().catch(() => {
  report({ stopped: phase, measured });
  process.exitCode = 1;
});
