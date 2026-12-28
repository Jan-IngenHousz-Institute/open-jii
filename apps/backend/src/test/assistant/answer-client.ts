import { randomUUID } from "node:crypto";

import { contract } from "@repo/api/contract";
import type {
  AssistantPage,
  AssistantTurnEvent,
} from "@repo/api/domains/assistant/assistant.schema";

import type { TestHarness } from "../test-harness";

const routes = contract.assistant;

/** What the web app does with one app instance, as the signed-in researcher. */
export class AnswerClient {
  constructor(
    private readonly app: TestHarness,
    private readonly userId: string,
  ) {}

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

  threads() {
    return this.signedIn(this.app.get(this.app.resolveOrpcPath(routes.listThreads)));
  }

  allowChanges(allowChanges: boolean) {
    const path = this.app.resolveOrpcPath(routes.updatePreferences);
    return this.signedIn(this.app.patch(path)).send({ allowChanges });
  }

  change(threadId: string, changeId: string) {
    const params = { id: threadId, changeId };
    return this.signedIn(this.app.get(this.app.resolveOrpcPath(routes.getChange, params)));
  }

  apply(threadId: string, changeId: string, inputDigest: string) {
    const params = { id: threadId, changeId };
    const path = this.app.resolveOrpcPath(routes.applyChange, params);
    return this.signedIn(this.app.post(path)).send({ inputDigest });
  }

  reject(threadId: string, changeId: string) {
    const params = { id: threadId, changeId };
    return this.signedIn(this.app.post(this.app.resolveOrpcPath(routes.rejectChange, params)));
  }

  undo(threadId: string, changeId: string) {
    const params = { id: threadId, changeId };
    return this.signedIn(this.app.post(this.app.resolveOrpcPath(routes.undoChange, params)));
  }

  undoTurn(threadId: string, turnId: string) {
    const params = { id: threadId, turnId };
    return this.signedIn(this.app.post(this.app.resolveOrpcPath(routes.undoTurn, params)));
  }

  status() {
    return this.signedIn(this.app.get(this.app.resolveOrpcPath(routes.getStatus)));
  }

  /** Follows a turn. `events` grows while the stream is open, and `ended` resolves once it is not. */
  async watch(threadId: string, turnId: string, after = 0) {
    this.app.signIn(this.userId);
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
    return request.withAuth(this.userId).unset("Authorization").set("Cookie", "test=mock");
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
