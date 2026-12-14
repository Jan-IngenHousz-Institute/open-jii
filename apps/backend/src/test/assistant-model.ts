import { createOpenAI } from "@ai-sdk/openai";
import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { wrapLanguageModel } from "ai";
import type { LanguageModel } from "ai";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { z } from "zod";

export interface GatewayTags {
  turn_id: string;
  researcher_id: string;
  organization_id: string;
}

export const outputLimit = 1024;
const endpoint = "system.ai.gpt-6-2-sol";
const cost = (input: number, output: number) => (input * 2.199967 + output * 10.999989) / 1e6;

// One local ledger across restarts. A lost connection keeps its reservation.
function adjust(usd: number) {
  const ledger = execFileSync("git", ["rev-parse", "--git-path", "assistant-panel-usd"], {
    encoding: "utf8",
  }).trim();
  mkdirSync(ledger + ".lock");
  try {
    const current = existsSync(ledger)
      ? z
          .number()
          .nonnegative()
          .parse(JSON.parse(readFileSync(ledger, "utf8")))
      : 0;
    const total = current + usd;
    if (total > 10) throw new Error("Spike budget exhausted");
    writeFileSync(ledger + ".tmp", JSON.stringify(total));
    renameSync(ledger + ".tmp", ledger);
  } finally {
    rmdirSync(ledger + ".lock");
  }
}

function sandbox() {
  const cli = (...args: string[]): unknown =>
    JSON.parse(
      execFileSync("databricks", [...args, "--profile", "sandbox", "-o", "json"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
  const { profiles } = z
    .object({ profiles: z.array(z.object({ name: z.string(), host: z.string().optional() })) })
    .parse(cli("auth", "profiles", "--skip-validate"));
  const host = profiles.find((p) => p.name === "sandbox")?.host;
  const launcher = readFileSync(
    execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim() +
      "/../spike-assistant-model-runtime/.claude/smoke/paid.mjs",
    "utf8",
  );
  if (
    !host?.startsWith("https://") ||
    !launcher.includes("if(host!==" + JSON.stringify(host) + ')throw Error("wrong sandbox")')
  )
    throw new Error();
  const token = z
    .object({ access_token: z.string().min(1), expiry: z.string().optional() })
    .parse(cli("auth", "token"));
  if (token.expiry && !(Date.parse(token.expiry) > Date.now())) throw new Error();
  return { baseURL: host + "/ai-gateway/mlflow/v1", apiKey: token.access_token };
}

@Injectable()
export class AssistantModel {
  create(
    tags: GatewayTags,
    record: (step: number, input: number, output: number) => void,
  ): Exclude<LanguageModel, string> {
    try {
      const stub =
        process.env.NODE_ENV === "test" ? process.env.ASSISTANT_TEST_MODEL_BASE_URL : undefined;
      if (stub && !/^http:\/\/127\.0\.0\.1:\d+(?:\/[a-zA-Z0-9_/-]*)?$/.test(stub))
        throw new Error();
      const { baseURL, apiKey } = stub ? { baseURL: stub, apiKey: "local-test-only" } : sandbox();
      let step = 0;
      let reservation = 0;
      const model = createOpenAI({
        baseURL,
        apiKey,
        headers: { "Databricks-Ai-Gateway-Request-Tags": JSON.stringify(tags) },
        fetch: async (url: RequestInfo | URL, init?: RequestInit) => {
          if (url !== baseURL + "/responses" || typeof init?.body !== "string" || reservation)
            throw new Error();
          const bytes = Buffer.byteLength(init.body);
          if (bytes > 262144) throw new Error();
          if (!stub) {
            reservation = cost(bytes + 16384, outputLimit);
            adjust(reservation);
          }
          return fetch(url, { ...init, redirect: "error" });
        },
      }).responses(endpoint);
      return wrapLanguageModel({
        model,
        middleware: {
          wrapStream: async ({ doStream }) => {
            const result = await doStream();
            return {
              ...result,
              stream: result.stream.pipeThrough(
                new TransformStream({
                  transform(chunk, controller) {
                    if (chunk.type === "finish") {
                      const input = chunk.usage.inputTokens.total;
                      const output = chunk.usage.outputTokens.total;
                      if (
                        input === undefined ||
                        output === undefined ||
                        input <= 0 ||
                        output < 0 ||
                        (!stub && cost(input, output) > reservation)
                      )
                        throw new Error();
                      // A stop during tool execution can precede Nest's end-of-step onUsage.
                      record(step++, input, output);
                      if (!stub) adjust(cost(input, output) - reservation);
                      reservation = 0;
                    }
                    controller.enqueue(chunk);
                  },
                }),
              ),
            };
          },
        },
      });
    } catch {
      throw new ServiceUnavailableException("Sandbox model unavailable");
    }
  }
}
