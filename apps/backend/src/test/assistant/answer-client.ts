import { randomUUID } from "node:crypto";

import { contract } from "@repo/api/contract";
import type {
  AssistantPage,
  AssistantTurnEvent,
} from "@repo/api/domains/assistant/assistant.schema";
import { sessions } from "@repo/database";

import type { TestHarness } from "../test-harness";

export const WEB_ORIGIN = "http://localhost:3000";

const routes = contract.assistant;

/** The stored session that every tool and every call to the model asks for. */
export async function storeSession(app: TestHarness, userId: string) {
  const [session] = await app.database
    .insert(sessions)
    .values({ userId, token: randomUUID(), expiresAt: new Date(Date.now() + 600_000) })
    .returning({ id: sessions.id, token: sessions.token });
  return session;
}

/** What the web app does with one app instance, as the signed-in researcher. */
export class AnswerClient {
  constructor(
    private readonly app: TestHarness,
    private readonly userId: string,
    private readonly session: { id: string; token: string },
  ) {}

  /** For someone who has just signed in. */
  static async signIn(app: TestHarness, userId: string) {
    return new AnswerClient(app, userId, await storeSession(app, userId));
  }

  ask(
    threadId: string,
    turnId: string = randomUUID(),
    question = "What is quantum yield?",
    page?: AssistantPage,
  ) {
    const path = this.app.resolveOrpcPath(routes.sendQuestion, { id: threadId });
    return this.signedIn(this.app.post(path)).send({ turnId, question, page });
  }

  stop(threadId: string, turnId: string) {
    const params = { id: threadId, turnId };
    return this.signedIn(this.app.post(this.app.resolveOrpcPath(routes.stopTurn, params)));
  }

  thread(threadId: string) {
    return this.signedIn(
      this.app.get(this.app.resolveOrpcPath(routes.getThread, { id: threadId })),
    );
  }

  status() {
    return this.signedIn(this.app.get(this.app.resolveOrpcPath(routes.getStatus)));
  }

  /** Follows a turn. `events` grows while the stream is open, and `ended` resolves once it is not. */
  async watch(threadId: string, turnId: string, after = 0) {
    this.app.signIn(this.userId, this.session);
    const origin = await this.app.application.getUrl();
    const path = this.app.resolveOrpcPath(routes.watchTurn, { id: threadId, turnId });
    const abort = new AbortController();
    const response = await fetch(`${origin}${path}?after=${after}`, {
      headers: { cookie: "test=mock" },
      signal: abort.signal,
    });
    const events: AssistantTurnEvent[] = [];
    const ended = readEvents(response, events);
    return { status: response.status, events, ended, leave: () => abort.abort() };
  }

  private signedIn(request: ReturnType<TestHarness["get"]>) {
    const authorized = request.withAuth(this.userId);
    this.app.signIn(this.userId, this.session);
    return authorized.unset("Authorization").set("Cookie", "test=mock").set("Origin", WEB_ORIGIN);
  }
}

async function readEvents(response: Response, events: AssistantTurnEvent[]): Promise<void> {
  let unread = "";
  try {
    for await (const chunk of response.body?.pipeThrough(new TextDecoderStream()) ?? []) {
      const blocks = (unread + chunk).split("\n\n");
      unread = blocks.pop() ?? "";
      for (const block of blocks) {
        const lines = block.split("\n");
        const data = lines.find((line) => line.startsWith("data: "))?.slice("data: ".length);
        if (data && !lines.includes("event: close")) {
          events.push(JSON.parse(data) as AssistantTurnEvent);
        }
      }
    }
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
  }
}

export const textOf = (events: AssistantTurnEvent[]) =>
  events.map((event) => (event.type === "text" ? event.text : "")).join("");
