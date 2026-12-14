import { ChatClient } from "@tanstack/ai-react";
import { fromChatTransport } from "@tanstack/ai-vercel-compat";
import { DefaultChatTransport } from "ai";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { FEATURE_FLAGS } from "@repo/analytics";
import type * as AuthServer from "@repo/auth/server";
import { eq, sessions } from "@repo/database";

import { mintAssistantGrant, verifyAssistantGrant } from "../mcp/assistant-grant";
import { assistantWithApp } from "./databricks-runtime";
import { startPostHogFlagReceiver } from "./posthog-flag-receiver";
import { TestHarness } from "./test-harness";

async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  return address.port;
}

describe.runIf(process.env.ASSISTANT_INTEGRATION === "1")("Databricks Apps with local MCP", () => {
  const app = TestHarness.App;
  let cookie: string, userId: string, sessionId: string, base: string;
  let postHog: Awaited<ReturnType<typeof startPostHogFlagReceiver>> | undefined;
  let agent: ReturnType<typeof spawn> | undefined;
  const paid = process.env.ASSISTANT_PAID === "sandbox";
  let mode: "success" | "hang" | "expire" = "success";
  let stopped = false,
    requests = 0;
  const model = createServer((req, res) => {
    const bytes: Buffer[] = [];
    req.on("data", (chunk: Buffer) => bytes.push(chunk));
    req.on("end", () => {
      const payload = JSON.parse(Buffer.concat(bytes).toString()) as {
        input: unknown[];
        tools: unknown[];
        model: string;
      };
      requests++;
      if (
        payload.tools.length !== 8 ||
        payload.model !== "system.ai.gpt-6-2-sol" ||
        !req.headers["databricks-ai-gateway-request-tags"]
      ) {
        res.writeHead(400).end();
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (data: unknown) => res.write("data: " + JSON.stringify(data) + "\n\n");
      const tool = payload.input.length === 1;
      if (!tool) send({ type: "response.output_text.delta", item_id: "answer", delta: "Done" });
      if (mode === "hang") {
        res.on("close", () => {
          stopped = true;
        });
        send({ type: "response.output_text.delta", item_id: "partial", delta: "Partial" });
        return;
      }
      const complete = () => {
        send({
          type: "response.completed",
          response: {
            usage: { input_tokens: 10, output_tokens: 5 },
            output: tool
              ? [
                  {
                    type: "function_call",
                    name: "list_experiments",
                    arguments: "{}",
                    call_id: "read",
                  },
                ]
              : [],
          },
        });
        res.end();
      };
      if (mode === "expire") setTimeout(complete, 2100);
      else complete();
    });
  });

  beforeAll(async () => {
    const { auth } = await vi.importActual<typeof AuthServer>("@repo/auth/server");
    postHog = await startPostHogFlagReceiver(() => ({
      [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: true,
    }));
    vi.stubEnv("POSTHOG_KEY", "phc_test");
    vi.stubEnv("POSTHOG_HOST", postHog.origin);
    await app.setup({ extraImports: [assistantWithApp], useProductionBodyParser: true });
    await app.beforeEach();
    app.sessionLookup.mockImplementation((options) => auth.api.getSession(options));
    const email = "spike-" + crypto.randomUUID() + "@example.com";
    userId = await app.createTestUser({ email, emailVerified: true, name: "Spike" });
    await app.personalOrganizationId(userId);
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
    if (!otp) throw new Error("Missing OTP");
    const { headers, response } = await auth.api.signInEmailOTP({
      body: { email, otp },
      returnHeaders: true,
    });
    cookie = headers
      .getSetCookie()
      .map((entry) => entry.split(";", 1)[0])
      .join("; ");
    const [session] = await app.database
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, response.user.id));
    sessionId = session.id;
    base = await app.application.getUrl();
    const service = createServer();
    const port = await listen(service);
    service.close();
    const url = "http://127.0.0.1:" + port;
    vi.stubEnv("ASSISTANT_APP_URL", url);
    const ledger = execFileSync(
      "git",
      ["rev-parse", "--git-path", paid ? "ojd2085-ledger.db" : "ojd2085-fixture.db"],
      { encoding: "utf8" },
    ).trim();
    const gateway = paid ? "" : "http://127.0.0.1:" + (await listen(model)) + "/v1";
    agent = spawn(".venv/bin/start-server", [], {
      cwd: resolve(import.meta.dirname, "../../../assistant-agent"),
      stdio: "ignore",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        PORT: String(port),
        ASSISTANT_PAID: paid ? "sandbox" : "",
        ASSISTANT_GATEWAY_URL: gateway,
        ASSISTANT_LEDGER: ledger,
        MLFLOW_TRACKING_URI: "sqlite:///" + ledger + ".traces.db",
        ASSISTANT_MCP_URL: base + "/mcp",
      },
    });
    for (let i = 0; i < 150; i++) {
      if (agent.exitCode !== null) throw new Error("Agent exited");
      if (
        await fetch(url + "/api/invocations", { method: "POST" })
          .then((r) => r.status === 401)
          .catch(() => false)
      )
        return;
      await pause(150);
    }
    throw new Error("App did not start");
  }, 45000);

  afterAll(async () => {
    agent?.kill();
    model.closeAllConnections();
    model.close();
    await app.teardown();
    await postHog?.close();
    vi.unstubAllEnvs();
  });

  it("streams a signed-in read and answer through the panel transport", async () => {
    const start = performance.now();
    let first = 0,
      deltaCount = 0,
      read = false,
      usage = false;
    const message =
      "Use list_experiments once, then tell me in a sentence how many experiments were returned.";
    const transport = new DefaultChatTransport({
      api: base + "/assistant-spike/stream",
      headers: { cookie },
      prepareSendMessagesRequest: () => ({ body: { message, runtime: "databricks" } }),
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await fetch(input, init);
        if (!res.ok || !res.body) throw new Error("HTTP " + res.status);
        let pending = "";
        return new Response(
          res.body
            .pipeThrough(new TextDecoderStream())
            .pipeThrough(
              new TransformStream<string, string>({
                transform(value, out) {
                  pending += value;
                  const lines = pending.split("\n");
                  pending = lines.pop() ?? "";
                  for (const line of lines) {
                    if (line.includes('"type":"text-delta"')) {
                      first ||= performance.now() - start;
                      deltaCount++;
                    }
                    if (line.includes('"type":"tool-output-available"')) read = true;
                    if (line.includes('"type":"data-usage"')) usage = true;
                  }
                  out.enqueue(value);
                },
              }),
            )
            .pipeThrough(new TextEncoderStream()),
          { headers: res.headers },
        );
      },
    });
    const client = new ChatClient({ threadId: "spike", connection: fromChatTransport(transport) });
    try {
      await client.sendMessage(message);
      console.info({ first, elapsed: performance.now() - start, deltaCount, read, usage });
      expect(!!client.getError()).toBe(false);
      expect(read).toBe(true);
      expect(usage).toBe(true);
      expect(first).toBeGreaterThan(0);
      const parts = client.getMessages().at(-1)?.parts;
      expect(parts?.some((p) => p.type === "text" && p.content.length > 0)).toBe(true);
      expect(
        parts?.some((p) => p.type === "tool-call" && p.name === "list_experiments" && !!p.output),
      ).toBe(true);
    } finally {
      client.dispose();
    }
  }, 140000);

  it.skipIf(paid)(
    "cancels the upstream model on disconnect",
    async () => {
      mode = "hang";
      const previous = requests;
      const stop = new AbortController();
      const res = await fetch(base + "/assistant-spike/stream", {
        method: "POST",
        headers: { cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Test", runtime: "databricks" }),
        signal: stop.signal,
      });
      if (!res.body) throw new Error("Missing stream");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) throw new Error("No partial text");
        if (value.includes("Partial")) break;
      }
      stop.abort();
      await vi.waitFor(() => expect(stopped).toBe(true), { timeout: 4000 });
      expect(requests).toBe(previous + 1);
    },
    12000,
  );

  it.skipIf(paid)(
    "refuses a tool when the grant expires during inference",
    async () => {
      mode = "expire";
      const previous = requests;
      vi.stubEnv("ASSISTANT_TOKEN_TTL_SECONDS", "2");
      const res = await fetch(base + "/assistant-spike/stream", {
        method: "POST",
        headers: { cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Test", runtime: "databricks" }),
        signal: AbortSignal.timeout(10000),
      });
      const text = await res.text();
      expect(text.includes('"type":"tool-input-available"')).toBe(true);
      expect(text.includes('"type":"tool-output-available"')).toBe(false);
      expect(text.includes('"type":"error"')).toBe(true);
      expect(text.endsWith("data: [DONE]\n\n")).toBe(true);
      expect(requests).toBe(previous + 1);
    },
    12000,
  );

  it("revokes on explicit release, expiry and session deletion", async () => {
    vi.stubEnv("ASSISTANT_TOKEN_TTL_SECONDS", "2");
    const a = await mintAssistantGrant(app.database, userId, sessionId);
    expect(!!(await verifyAssistantGrant(a.token))).toBe(true);
    a.revoke();
    expect(await verifyAssistantGrant(a.token)).toBeNull();
    const b = await mintAssistantGrant(app.database, userId, sessionId);
    await pause(2050);
    expect(await verifyAssistantGrant(b.token)).toBeNull();
    vi.stubEnv("ASSISTANT_TOKEN_TTL_SECONDS", "300");
    const c = await mintAssistantGrant(app.database, userId, sessionId);
    await app.database.delete(sessions).where(eq(sessions.id, sessionId));
    expect(await verifyAssistantGrant(c.token)).toBeNull();
    c.revoke();
  });
});
