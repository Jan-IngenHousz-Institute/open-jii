import { Logger } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import type { AssistantThread, AssistantTurn } from "@repo/api/domains/assistant/assistant.schema";
import { agentWritesEnabled } from "@repo/auth/mcp";
import {
  assistantDeletedThreads,
  assistantThreads,
  assistantTurnEvents,
  assistantTurns,
  assistantUsageDays,
  createSecondaryDatabase,
  eq,
  sql,
} from "@repo/database";
import type { Transaction } from "@repo/database";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { DatabricksResponsesService } from "../../common/modules/databricks/services/gateway/responses.service";
import { AppError, assertSuccess, failure } from "../../common/utils/fp-utils";
import { AnswerClient, textOf } from "../../test/assistant/answer-client";
import { useScriptedModel } from "../../test/assistant/scripted-model";
import type { ScriptedCall } from "../../test/assistant/scripted-model";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { UserRepository } from "../../users/core/repositories/user.repository";
import { AnswerLogRetentionService } from "../application/services/answer-log-retention.service";
import { MAX_MODEL_CALLS, TIME_LIMIT_MS } from "../application/services/answer-runner.service";
import {
  MAX_STREAMS_PER_USER,
  SIGN_IN_CHECK_MS,
  STREAM_LIFETIME_MS,
  TurnWatchService,
} from "../application/services/turn-watch.service";
import { ANSWER_MAX_LENGTH } from "../core/answer-draft";
import { AnswerModelError } from "../core/ports/answer-model.port";
import { AssistantTurnRepository } from "../core/repositories/assistant-turn.repository";

// Two tasks of the service on one database.
const first = TestHarness.App;
const second = TestHarness.peer();
const apps = [first, second];

describe("answers", () => {
  let userId: string;
  let one: AnswerClient;
  let two: AnswerClient;
  let calls: ScriptedCall[];
  let settings: { isEnabled: boolean; payload?: unknown };

  beforeAll(async () => {
    for (const app of apps) await app.setup();
  });
  beforeEach(async () => {
    await first.beforeEach();
    userId = await first.createTestUser();
    one = new AnswerClient(first, userId);
    two = new AnswerClient(second, userId);
    calls = useScriptedModel(apps);
    settings = { isEnabled: true };
    for (const app of apps) {
      const analytics = app.module.get(AnalyticsAdapter);
      vi.spyOn(analytics, "isFeatureFlagEnabled").mockResolvedValue(true);
      vi.spyOn(analytics, "readEnvironmentFeatureFlag").mockImplementation(() =>
        Promise.resolve(settings),
      );
    }
  });
  afterEach(() => {
    for (const call of calls) call.end();
    first.afterEach();
  });
  afterAll(async () => {
    await second.teardown();
    await first.teardown();
  });

  const eventually = (check: () => unknown) => vi.waitFor(check, { timeout: 5_000, interval: 20 });

  const storedTurn = async (id: string) =>
    (await first.database.select().from(assistantTurns).where(eq(assistantTurns.id, id)))[0];

  const usageDay = async () => (await first.database.select().from(assistantUsageDays)).at(0);

  /** A question the first task is answering. */
  async function askOne(threadId = randomUUID(), question?: string) {
    const turnId = randomUUID();
    await one.ask(threadId, turnId, question).expect(200);
    await eventually(() => expect(calls.at(-1)?.request.turnId).toBe(turnId));
    return { threadId, turnId, call: calls[calls.length - 1] };
  }

  const ended = (turnId: string) =>
    eventually(async () => expect((await storedTurn(turnId)).state).not.toBe("running"));

  const expireLease = (turnId: string) =>
    first.database
      .update(assistantTurns)
      .set({ leaseExpiresAt: sql`now() - interval '1 second'` })
      .where(eq(assistantTurns.id, turnId));

  const deleteThread = (threadId: string) =>
    second
      .delete(`/api/v1/assistant/threads/${threadId}`)
      .withAuth(userId)
      .unset("Authorization")
      .set("Cookie", "test=mock");

  const closeAccount = () =>
    first.database.transaction((tx) => first.module.get(UserRepository).delete(tx, userId));

  const lost = failure(AppError.internal("The database is away"));

  describe("sending", () => {
    it.each([
      { title: "the same turn", newTurn: false, statuses: Array<number>(10).fill(200) },
      { title: "ten turns", newTurn: true, statuses: [200, ...Array<number>(9).fill(409)] },
    ])("starts one answer when $title arrive at once at two tasks", async (sent) => {
      const threadId = randomUUID();
      const turnId = randomUUID();
      const responses = await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          (index % 2 ? one : two).ask(threadId, sent.newTurn ? randomUUID() : turnId).then(),
        ),
      );

      expect(responses.map(({ status }) => status).sort()).toEqual(sent.statuses);
      for (const { body } of responses.filter(({ status }) => status === 409)) {
        expect(body).toMatchObject({ data: { code: "ASSISTANT_ANSWER_RUNNING" } });
      }
      expect(await first.database.select().from(assistantTurns)).toHaveLength(1);
      expect(calls).toHaveLength(1);
      expect(await usageDay()).toMatchObject({ questions: 1 });
    });

    it("names a new thread after its question and moves it up on every later one", async () => {
      const question = `  ${"measure ".repeat(20)}\nmore detail`;
      const { threadId, call } = await askOne(randomUUID(), question);
      const [thread] = await first.database.select().from(assistantThreads);
      expect(thread.title.length).toBeLessThanOrEqual(81);
      expect(thread.title).toMatch(/^measure .*measure…$/);

      call.say("Yes.").end();
      await ended(call.request.turnId);
      await askOne(threadId);
      const [later] = await first.database.select().from(assistantThreads);
      expect(later.lastUsedAt.getTime()).toBeGreaterThan(thread.lastUsedAt.getTime());
      expect(later.title).toBe(thread.title);
    });

    it("gives the finished answer to a repeated send, and refuses another question", async () => {
      const { threadId, turnId, call } = await askOne();
      call.say("Photons used.").end();
      await ended(turnId);

      const repeated = await two.ask(threadId, turnId).expect(200);
      expect(repeated.body).toMatchObject({
        state: "succeeded",
        answer: [{ type: "text", text: "Photons used." }],
      });
      await two.ask(threadId, turnId, "Something else?").expect(409);
      expect(calls).toHaveLength(1);
    });

    it("refuses a question for someone else's thread as if it were missing", async () => {
      const { threadId, turnId, call } = await askOne();
      const other = new AnswerClient(second, await first.createTestUser());
      await other.ask(threadId).expect(404);
      await other.stop(threadId, turnId).expect(404);
      expect((await other.watch(threadId, turnId)).status).toBe(404);
      expect(call.request.signal.aborted).toBe(false);
      expect(calls).toHaveLength(1);
    });

    it("refuses an empty question and names the limit of a long one", async () => {
      await one.ask(randomUUID(), randomUUID(), "  ").expect(400);
      const long = await one.ask(randomUUID(), randomUUID(), "a".repeat(4_001));
      expect(long.status).toBe(400);
      expect(long.body).toMatchObject({
        data: { code: "ASSISTANT_QUESTION_TOO_LONG", details: { maxLength: 4_000 } },
      });
      expect(await first.database.select().from(assistantThreads)).toEqual([]);
    });

    it("refuses text that the database cannot store", async () => {
      await one.ask(randomUUID(), randomUUID(), "a\u0000b").expect(400);
      expect(await first.database.select().from(assistantThreads)).toEqual([]);
    });

    it("knows a repeated send by its ids in upper case too", async () => {
      const threadId = randomUUID();
      const turnId = randomUUID();
      await one.ask(threadId.toUpperCase(), turnId.toUpperCase()).expect(200);
      await one.ask(threadId.toUpperCase(), turnId.toUpperCase()).expect(200);
      await two.ask(threadId, turnId).expect(200);
      expect(await usageDay()).toMatchObject({ questions: 1 });
    });

    it("does not bring a deleted thread back, until its id is forgotten a day later", async () => {
      const { threadId, turnId, call } = await askOne();
      call.say("Done.").end();
      await ended(turnId);
      await deleteThread(threadId).expect(204);

      await two.ask(threadId, turnId).expect(404);
      expect(await first.database.select().from(assistantThreads)).toEqual([]);
      expect(calls).toHaveLength(1);
      expect(await usageDay()).toMatchObject({ questions: 1 });

      const retention = first.module.get(AnswerLogRetentionService);
      await retention.purge();
      expect(await first.database.select().from(assistantDeletedThreads)).toHaveLength(1);
      await first.database
        .update(assistantDeletedThreads)
        .set({ deletedAt: sql`now() - interval '25 hours'` });
      await retention.purge();
      expect(await first.database.select().from(assistantDeletedThreads)).toEqual([]);
    });

    it("refuses a repeated send that waited for the delete of its thread", async () => {
      const { threadId, turnId, call } = await askOne();
      call.say("Done.").end();
      await ended(turnId);

      const [repeated] = await whileThreadIsHeld(threadId, async (deleting) => {
        await deleting.delete(assistantThreads).where(eq(assistantThreads.id, threadId));
        await deleting.insert(assistantDeletedThreads).values({ threadId });
        const sent = two.ask(threadId, turnId).then();
        await eventually(async () => {
          const [{ waiting }] = await first.database.execute<{ waiting: number }>(
            sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock'`,
          );
          expect(waiting).toBeGreaterThanOrEqual(1);
        });
        return [sent];
      });

      expect((await repeated).status).toBe(404);
      expect(await first.database.select().from(assistantThreads)).toEqual([]);
      expect(calls).toHaveLength(1);
    });

    it("sends the thread so far, without failed answers", async () => {
      const { threadId, turnId, call } = await askOne(randomUUID(), "One?");
      call.say("First.").end();
      await ended(turnId);
      const failing = await askOne(threadId, "Two?");
      failing.call.say("Half").fail(new AnswerModelError("provider_refused"));
      await ended(failing.turnId);
      const stopped = await askOne(threadId, "Three?");
      stopped.call.say("Third, cut");
      await eventually(async () =>
        expect(await first.database.select().from(assistantTurnEvents)).toHaveLength(5),
      );
      await one.stop(threadId, stopped.turnId).expect(200);

      const { call: last } = await askOne(threadId, "Four?");
      expect(last.request.messages.slice(2)).toEqual([
        { role: "user", content: "One?" },
        { role: "assistant", content: "First." },
        { role: "user", content: "Three?" },
        { role: "assistant", content: "Third, cut" },
        { role: "user", content: "Four?" },
      ]);
    });
  });

  describe("a turn that is lost before the model is asked", () => {
    it.each(["stopped", "deleted", "closed with its account"])(
      "does not send the question again once it was %s",
      async (how) => {
        const { threadId, turnId, call } = await askOne();
        call.fail(new AnswerModelError("provider_error"));
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (how === "stopped") await two.stop(threadId, turnId).expect(200);
        else if (how === "deleted") await deleteThread(threadId).expect(204);
        else await closeAccount();

        await new Promise((resolve) => setTimeout(resolve, 1_300));
        expect(calls).toHaveLength(1);
      },
    );

    it("reads nothing of the thread that someone else started under the same id", async () => {
      const repository = first.module.get(AssistantTurnRepository);
      const readHistory = repository.history.bind(repository) as typeof repository.history;
      const release = Promise.withResolvers<void>();
      const history = vi.spyOn(repository, "history").mockImplementationOnce(async (run) => {
        await release.promise;
        return readHistory(run);
      });
      const threadId = randomUUID();
      const turnId = randomUUID();
      await one.ask(threadId, turnId, "Mine?").expect(200);
      await deleteThread(threadId).expect(204);
      await first.database.delete(assistantDeletedThreads);

      const other = new AnswerClient(second, await first.createTestUser());
      const otherTurnId = randomUUID();
      await other.ask(threadId, otherTurnId, "Theirs?").expect(200);
      await eventually(() => expect(calls).toHaveLength(1));
      calls[0].say("Their answer.").end();
      await ended(otherTurnId);

      release.resolve();
      expect(await history.mock.results[0].value).toMatchObject({ value: [] });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(calls.map(({ request }) => request.turnId)).toEqual([otherTurnId]);
    });

    it.each(["history", "record"] as const)(
      "gives the question back without asking when '%s' fails",
      async (method) => {
        const repository = first.module.get(AssistantTurnRepository);
        vi.spyOn(repository, method).mockResolvedValueOnce(lost);
        const turnId = randomUUID();
        await one.ask(randomUUID(), turnId).expect(200);
        await ended(turnId);

        expect(await storedTurn(turnId)).toMatchObject({
          state: "failed",
          failureReason: "interrupted",
          ...{ inputTokens: 0, costMicroUsd: 0, isUsageEstimated: false },
        });
        expect(await usageDay()).toMatchObject({ questions: 0 });
        expect(calls).toEqual([]);
      },
    );

    it("counts nothing for a question that never left", async () => {
      const model = first.module.get(DatabricksResponsesService);
      // As without a token: it gives up before it asks whether it may send.
      const answer = vi.spyOn(model, "answer").mockImplementation(() => {
        throw new AnswerModelError("provider_error");
      });
      const turnId = randomUUID();
      await one.ask(randomUUID(), turnId).expect(200);
      await ended(turnId);

      expect(answer).toHaveBeenCalledTimes(2);
      expect(await storedTurn(turnId)).toMatchObject({
        failureReason: "provider_error",
        ...{ inputTokens: 0, costMicroUsd: 0, isUsageEstimated: false },
      });
    });
  });

  describe("watching", () => {
    it("shows the text on another task while the model is still writing", async () => {
      const { threadId, turnId, call } = await askOne();
      const { events, ended: over } = await two.watch(threadId, turnId);

      for (const text of ["Quantum", " yield", " is a ratio."]) {
        call.say(text);
        await eventually(() => expect(textOf(events)).toContain(text));
      }
      expect(events.map(({ type }) => type)).toEqual(["text", "text", "text"]);
      expect((await storedTurn(turnId)).state).toBe("running");

      call.end();
      await over;
      expect(events.at(-1)).toEqual({
        type: "end",
        position: 4,
        state: "succeeded",
        failureReason: null,
        canRetry: false,
      });
      expect((await storedTurn(turnId)).answer).toEqual([{ type: "text", text: textOf(events) }]);
    });

    it("continues after a reload with nothing missing or doubled", async () => {
      const { threadId, turnId, call } = await askOne();
      const before = await two.watch(threadId, turnId);
      call.say("One 🌱");
      await eventually(() => expect(before.events).toHaveLength(1));
      before.leave();
      await before.ended;
      const seen = before.events[0];
      const position = seen.type === "text" ? seen.position : 0;

      call.say(" two");
      const after = await one.watch(threadId, turnId, position);
      await eventually(() => expect(textOf(after.events)).toBe(" two"));
      call.say(" three").end();
      await after.ended;

      const whole = await two.watch(threadId, turnId);
      await whole.ended;
      expect(textOf(before.events) + textOf(after.events)).toBe("One 🌱 two three");
      expect(whole.events).toEqual([...before.events, ...after.events]);
    });

    it("gives the saved answer once the log is removed, a day after the end", async () => {
      const { threadId, turnId, call } = await askOne();
      call.say("Kept.").end();
      await ended(turnId);
      const retention = first.module.get(AnswerLogRetentionService);
      await retention.purge();
      expect(await first.database.select().from(assistantTurnEvents)).toHaveLength(2);

      await first.database
        .update(assistantTurns)
        .set({ finishedAt: sql`now() - interval '25 hours'` });
      await retention.purge();
      expect(await first.database.select().from(assistantTurnEvents)).toEqual([]);

      const { events, ended: over } = await two.watch(threadId, turnId, 1);
      await over;
      expect(events).toEqual([
        { type: "answer", answer: [{ type: "text", text: "Kept." }] },
        { type: "end", position: 2, state: "succeeded", failureReason: null, canRetry: false },
      ]);
    });

    it("gives the saved answer when the log is removed just as someone starts to read", async () => {
      const { threadId, turnId, call } = await askOne();
      call.say("Kept.").end();
      await ended(turnId);
      const repository = second.module.get(AssistantTurnRepository);
      const poll = repository.poll.bind(repository) as typeof repository.poll;
      vi.spyOn(repository, "poll").mockImplementationOnce(async (readers) => {
        await first.database.delete(assistantTurnEvents);
        return poll(readers);
      });

      const { events, ended: over } = await two.watch(threadId, turnId);
      await over;
      expect(events).toEqual([
        { type: "answer", answer: [{ type: "text", text: "Kept." }] },
        { type: "end", position: 1, state: "succeeded", failureReason: null, canRetry: false },
      ]);
    });

    it("sends nothing of someone else's answer under the same turn id", async () => {
      const { threadId, turnId } = await askOne();
      const repository = second.module.get(AssistantTurnRepository);
      const poll = repository.poll.bind(repository) as typeof repository.poll;
      const release = Promise.withResolvers<void>();
      vi.spyOn(repository, "poll").mockImplementationOnce(async (readers) => {
        await release.promise;
        return poll(readers);
      });
      const { events, ended: over } = await two.watch(threadId, turnId);

      await deleteThread(threadId).expect(204);
      const other = new AnswerClient(second, await first.createTestUser());
      await other.ask(randomUUID(), turnId, "Theirs?").expect(200);
      await eventually(() => expect(calls).toHaveLength(2));
      calls[1].say("Their answer.").end();
      await ended(turnId);

      release.resolve();
      await over;
      expect(events).toEqual([]);
    });

    it("refuses a position the answer never had, and spares the other readers", async () => {
      const { threadId, turnId, call } = await askOne();
      const honest = await two.watch(threadId, turnId);
      expect((await two.watch(threadId, turnId, 2 ** 31)).status).toBe(400);
      expect((await two.watch(threadId, turnId, 1)).status).toBe(400);

      call.say("Still here.").end();
      await honest.ended;
      expect(textOf(honest.events)).toBe("Still here.");
      expect((await two.watch(threadId, turnId, 3)).status).toBe(400);

      const atTheEnd = await two.watch(threadId, turnId, 2);
      await atTheEnd.ended;
      expect(atTheEnd).toMatchObject({ status: 200, events: [] });
    });

    it("skips events and parts that a newer task wrote", async () => {
      const { threadId, turnId, call } = await askOne();
      call.say("Known.").end();
      await ended(turnId);
      const unknown = { type: "hologram", url: "x" };
      await first.database
        .update(assistantTurnEvents)
        .set({ position: 3 })
        .where(eq(assistantTurnEvents.position, 2));
      await first.database
        .insert(assistantTurnEvents)
        .values({ turnId, position: 2, event: unknown });
      await first.database
        .update(assistantTurns)
        .set({ answer: [unknown as never, { type: "text", text: "Known." }] });

      const thread: SuperTestResponse<AssistantThread> = await one.thread(threadId).expect(200);
      expect(thread.body.turns[0].answer).toEqual([{ type: "text", text: "Known." }]);
      const { events, ended: over } = await one.watch(threadId, turnId);
      await over;
      expect(events.map(({ type }) => type)).toEqual(["text", "end"]);
    });

    it(
      "ends the stream after sign-out and still saves the answer",
      async () => {
        const { threadId, turnId, call } = await askOne();
        const { events, ended: over } = await two.watch(threadId, turnId);
        call.say("Before.");
        await eventually(() => expect(events).toHaveLength(1));

        first.sessionLookup.mockResolvedValue(null);
        await over;
        call.say("After.").end();
        await ended(turnId);

        expect(textOf(events)).toBe("Before.");
        expect((await storedTurn(turnId)).answer).toEqual([
          { type: "text", text: "Before.After." },
        ]);
      },
      15_000 + SIGN_IN_CHECK_MS,
    );

    it(
      "checks a session once for all of its streams, and leaves the other sessions alone",
      async () => {
        const { threadId, turnId } = await askOne();
        const watch = second.module.get(TurnWatchService);
        const open = (sessionId: string, isSignedIn: () => Promise<boolean>) => {
          const opened = watch.open({ threadId, turnId, userId, after: 0, sessionId, isSignedIn });
          assertSuccess(opened);
          return opened.value;
        };
        const signedOut = vi.fn(() => Promise.resolve(false));
        const signedIn = vi.fn(() => Promise.resolve(true));
        const leaving = Array.from({ length: 5 }, () => open("signed out", signedOut));
        const staying = open("signed in", signedIn);
        const next = staying.next();

        const results = await Promise.all(leaving.map((stream) => stream.next()));
        expect(results.map(({ done }) => done)).toEqual(Array<boolean>(5).fill(true));
        expect(signedOut).toHaveBeenCalledTimes(1);

        await eventually(() => expect(signedIn).toHaveBeenCalledTimes(1));
        calls[0].say("For who stayed");
        expect((await next).value).toMatchObject({ text: "For who stayed" });
        await staying.return();
      },
      15_000 + SIGN_IN_CHECK_MS,
    );

    it.each(["its task shuts down", "a read fails"])(
      "leaves no timer behind when %s",
      async (how) => {
        const timers = vi.spyOn(globalThis, "setTimeout");
        const cleared = vi.spyOn(globalThis, "clearTimeout");
        const { threadId, turnId } = await askOne();
        const watch = second.module.get(TurnWatchService);
        const poll = vi.spyOn(second.module.get(AssistantTurnRepository), "poll");
        if (how === "a read fails") poll.mockResolvedValueOnce(lost);
        const { ended: over } = await two.watch(threadId, turnId);
        if (how === "its task shuts down") watch.onModuleDestroy();
        await over;

        const lifetimes = timers.mock.results.filter(
          (_, index) => timers.mock.calls[index][1] === STREAM_LIFETIME_MS,
        );
        expect(lifetimes).toHaveLength(1);
        expect(cleared).toHaveBeenCalledWith(lifetimes[0].value);
      },
    );

    it("limits one researcher's open streams", async () => {
      const { threadId, turnId } = await askOne();
      const open: Awaited<ReturnType<AnswerClient["watch"]>>[] = [];
      for (let count = 0; count < MAX_STREAMS_PER_USER; count++) {
        open.push(await two.watch(threadId, turnId));
      }
      expect((await two.watch(threadId, turnId)).status).toBe(429);

      open[0].leave();
      await eventually(async () => {
        const next = await two.watch(threadId, turnId);
        open.push(next);
        expect(next.status).toBe(200);
      });
      for (const stream of open) stream.leave();
      await Promise.all(open.map((stream) => stream.ended));
    });
  });

  describe("stopping", () => {
    it("frees the thread at once on another task, keeps the text and leaves the model", async () => {
      const { threadId, turnId, call } = await askOne();
      const { events, ended: over } = await one.watch(threadId, turnId);
      call.say("Half an answer");
      await eventually(() => expect(events).toHaveLength(1));

      const stopped: SuperTestResponse<AssistantTurn> = await two
        .stop(threadId, turnId)
        .expect(200);
      expect(stopped.body).toMatchObject({
        state: "stopped",
        failureReason: null,
        canRetry: false,
        answer: [{ type: "text", text: "Half an answer" }],
      });
      await two.ask(threadId).expect(200);

      await eventually(() => expect(call.request.signal.aborted).toBe(true));
      await over;
      expect(events.at(-1)).toMatchObject({ type: "end", state: "stopped" });
      expect(await usageDay()).toMatchObject({ questions: 2 });
      expect(await storedTurn(turnId)).toMatchObject({ isUsageEstimated: true, leaseId: null });
      expect((await storedTurn(turnId)).costMicroUsd).toBeGreaterThan(0);
    });

    it("charges an estimate when it comes right after the question was sent", async () => {
      const { threadId, turnId, call } = await askOne();
      const stopped = await two.stop(threadId, turnId).expect(200);
      expect(stopped.body).toMatchObject({ state: "stopped", answer: [] });

      const characters = call.request.messages.reduce(
        (sum, { content }) => sum + content.length,
        0,
      );
      const turn = await storedTurn(turnId);
      expect(turn).toMatchObject({
        inputTokens: Math.ceil(characters / 4),
        isUsageEstimated: true,
      });
      expect(turn.costMicroUsd).toBeGreaterThan(0);
      expect(await usageDay()).toMatchObject({ costMicroUsd: turn.costMicroUsd });
    });

    it("counts a call that is sent while an older write is on its way", async () => {
      const { threadId, turnId, call } = await askOne();
      const repository = first.module.get(AssistantTurnRepository);
      const older = Promise.withResolvers<void>();
      const writes = vi.spyOn(repository, "record").mockImplementationOnce(async (...write) => {
        await older.promise;
        return second.module.get(AssistantTurnRepository).record(...write);
      });
      call.say("Half an answer");
      await eventually(() => expect(writes).toHaveBeenCalledOnce());

      const sent = call.request.confirmSend(400_000);
      // Time for the newer write to overtake the older one, if it could.
      await Promise.race([sent, delay(500)]);
      older.resolve();
      expect(await sent).toBe(true);
      await writes.mock.results[0].value;
      await two.stop(threadId, turnId).expect(200);

      const { inputTokens, costMicroUsd } = await storedTurn(turnId);
      expect(inputTokens).toBeGreaterThan(100_000);
      expect(await usageDay()).toMatchObject({ inputTokens, costMicroUsd });
    });

    it("gives the question back when the runner had died", async () => {
      const { threadId, turnId } = await askOne();
      await expireLease(turnId);
      const response = await two.stop(threadId, turnId).expect(200);
      expect(response.body).toMatchObject({ state: "failed", failureReason: "interrupted" });
      expect(await usageDay()).toMatchObject({ questions: 0 });
    });

    it("leaves a finished turn as it is", async () => {
      const { threadId, turnId, call } = await askOne();
      call.say("Done.").end();
      await ended(turnId);
      const before = await storedTurn(turnId);
      const response = await two.stop(threadId, turnId).expect(200);
      expect(response.body).toMatchObject({ state: "succeeded" });
      expect(await storedTurn(turnId)).toEqual(before);
    });

    it("stops the answer of a deleted thread and still counts it", async () => {
      const { threadId, call } = await askOne();
      call.say("Gone soon");
      await eventually(async () =>
        expect(await first.database.select().from(assistantTurnEvents)).toHaveLength(1),
      );
      await deleteThread(threadId).expect(204);

      await eventually(() => expect(call.request.signal.aborted).toBe(true));
      const day = await usageDay();
      expect(day?.questions).toBe(1);
      expect(day?.costMicroUsd).toBeGreaterThan(0);
    });
  });

  /** Holds the thread's row, as a delete and an account closure do before they reach its turns. */
  async function whileThreadIsHeld<T>(
    threadId: string,
    run: (tx: Transaction) => Promise<T>,
  ): Promise<T> {
    const holder = createSecondaryDatabase();
    try {
      return await holder.database.transaction(async (tx) => {
        await tx
          .select()
          .from(assistantThreads)
          .where(eq(assistantThreads.id, threadId))
          .for("update");
        return run(tx);
      });
    } finally {
      await holder.close();
    }
  }

  describe("ending", () => {
    it.each(["finished", "stopped", "repaired"])(
      "is %s without waiting for the thread, which a delete may hold",
      async (how) => {
        const { threadId, turnId, call } = await askOne();
        call.say("Kept.").report(1_000, 400, 200);
        await eventually(async () =>
          expect(await storedTurn(turnId)).toMatchObject({ costMicroUsd: 1_782 }),
        );

        await whileThreadIsHeld(threadId, async () => {
          if (how === "finished") call.end();
          if (how === "stopped") await two.stop(threadId, turnId).expect(200);
          if (how === "repaired") {
            await expireLease(turnId);
            await two.thread(threadId).expect(200);
          }
          await ended(turnId);
        });
        expect(await usageDay()).toMatchObject({ questions: 1, costMicroUsd: 1_782 });
      },
    );

    it("survives a stop, a delete and an account closure that arrive at once", async () => {
      const { threadId, turnId, call } = await askOne();
      call.say("Half").end();
      const [stopped, deleted] = await Promise.all([
        two.stop(threadId, turnId).then(),
        deleteThread(threadId).then(),
        closeAccount(),
      ]);

      expect([200, 404]).toContain(stopped.status);
      expect([204, 404]).toContain(deleted.status);
      expect(await storedTurn(turnId)).toBeUndefined();
      expect(await usageDay()).toBeUndefined();
    });

    it("is saved with a second try when the first one fails", async () => {
      const logged = vi.spyOn(Logger.prototype, "error");
      const repository = first.module.get(AssistantTurnRepository);
      const finish = vi.spyOn(repository, "finish").mockResolvedValueOnce(lost);
      const { turnId, call } = await askOne();
      call.say("Kept.").end();
      await ended(turnId);

      expect(finish).toHaveBeenCalledTimes(2);
      expect(await storedTurn(turnId)).toMatchObject({
        state: "succeeded",
        answer: [{ type: "text", text: "Kept." }],
      });
      expect(logged).toHaveBeenCalledWith(
        expect.objectContaining({ errorCode: "ASSISTANT_ANSWER_NOT_SAVED", turnId }),
      );
    });
  });

  describe("a runner that is gone", () => {
    it.each(["read", "watched", "asked again"])(
      "leaves a failed turn with its text once the thread is %s",
      async (how) => {
        const { threadId, turnId } = await deadTurn();
        await expireLease(turnId);

        if (how === "read") {
          const response: SuperTestResponse<AssistantThread> = await two.thread(threadId);
          expect(response.body.turns[0]).toMatchObject({
            state: "failed",
            failureReason: "interrupted",
            canRetry: true,
            answer: [{ type: "text", text: "Half" }],
          });
        }
        if (how === "watched") {
          const { events, ended: over } = await two.watch(threadId, turnId);
          await over;
          expect(textOf(events)).toBe("Half");
          expect(events.at(-1)).toMatchObject({ failureReason: "interrupted", canRetry: true });
        }
        await two.ask(threadId).expect(200);

        expect(await storedTurn(turnId)).toMatchObject({
          state: "failed",
          failureReason: "interrupted",
          answer: [{ type: "text", text: "Half" }],
        });
      },
    );

    it("gives the repaired turn to a repeated send", async () => {
      const { threadId, turnId } = await deadTurn();
      await expireLease(turnId);
      const repeated = await two.ask(threadId, turnId, "Why?").expect(200);
      expect(repeated.body).toMatchObject({ state: "failed", failureReason: "interrupted" });
    });

    it("leaves a repaired turn also when the new question is refused", async () => {
      const { threadId, turnId } = await deadTurn();
      await expireLease(turnId);
      await first.database.update(assistantUsageDays).set({ questions: 40 });
      await two.ask(threadId).expect(429);
      expect(await storedTurn(turnId)).toMatchObject({ failureReason: "interrupted" });
    });

    it("is not repaired by someone else's requests", async () => {
      const { threadId, turnId } = await deadTurn();
      await expireLease(turnId);
      const before = await storedTurn(turnId);
      const other = new AnswerClient(second, await first.createTestUser());
      await other.thread(threadId).expect(404);
      await other.ask(threadId).expect(404);
      expect(await storedTurn(turnId)).toEqual(before);
    });

    it("cannot save an answer after its lease ran out, and closes the turn itself", async () => {
      const { turnId, call } = await askOne();
      await expireLease(turnId);
      call.say("Late").end();
      await ended(turnId);
      expect(await storedTurn(turnId)).toMatchObject({
        state: "failed",
        failureReason: "interrupted",
        answer: [],
      });
    });

    it("keeps the thread taken while the lease still holds", async () => {
      const { threadId } = await deadTurn();
      await two.thread(threadId).expect(200);
      const refused = await two.ask(threadId).expect(409);
      expect(refused.body).toMatchObject({ data: { code: "ASSISTANT_ANSWER_RUNNING" } });
    });

    it("cannot write once its turn was closed by someone else", async () => {
      const { threadId, turnId, call } = await askOne();
      call.say("Kept");
      await eventually(async () =>
        expect(await first.database.select().from(assistantTurnEvents)).toHaveLength(1),
      );
      await expireLease(turnId);
      // The runner renews its lease as it writes, so this one is taken for dead in between.
      const repository = second.module.get(AssistantTurnRepository);
      assertSuccess(await repository.closeExpired({ threadId, userId }));
      const closed = await storedTurn(turnId);
      expect(closed).toMatchObject({ state: "failed", failureReason: "interrupted" });

      call.say(" and lost");
      await eventually(() => expect(call.request.signal.aborted).toBe(true));
      expect(await storedTurn(turnId)).toEqual(closed);
      expect(await first.database.select().from(assistantTurnEvents)).toHaveLength(2);
    });

    it("cannot write with a lease that is not the turn's", async () => {
      const { turnId, leaseId } = await deadTurn();
      const repository = second.module.get(AssistantTurnRepository);
      const before = await storedTurn(turnId);
      const stale = { turnId, leaseId: randomUUID() };
      const event = { position: 9, event: { type: "text", text: "Late" } } as const;
      const usage = {
        inputTokens: 9,
        cachedInputTokens: 0,
        outputTokens: 9,
        costMicroUsd: 9,
        isUsageEstimated: false,
      };

      expect(await repository.record(stale, [event], usage)).toMatchObject({ value: false });
      expect(
        await repository.finish(stale, [event], usage, { state: "succeeded", failureReason: null }),
      ).toMatchObject({ value: false });
      expect(await storedTurn(turnId)).toEqual(before);
      expect(await repository.record({ turnId, leaseId }, [event], usage)).toMatchObject({
        value: true,
      });
    });

    /** A turn whose task was killed: claimed and partly written, with nobody working on it. */
    async function deadTurn() {
      const threadId = randomUUID();
      const turnId = randomUUID();
      const leaseId = randomUUID();
      const repository = first.module.get(AssistantTurnRepository);
      assertSuccess(
        await repository.claim(
          userId,
          { id: threadId, turnId, question: "Why?" },
          "Why?",
          { isPaused: false, model: "gpt-6-1-terra", effort: "medium", dailyQuestions: 40 },
          leaseId,
        ),
      );
      const usage = {
        inputTokens: 5,
        cachedInputTokens: 0,
        outputTokens: 1,
        costMicroUsd: 11,
        isUsageEstimated: true,
      };
      const text = { position: 1, event: { type: "text", text: "Half" } } as const;
      assertSuccess(await repository.record({ turnId, leaseId }, [text], usage));
      return { threadId, turnId, leaseId };
    }

    it("saves what it has when its task shuts down", async () => {
      const leaving = TestHarness.peer();
      await leaving.setup();
      calls = useScriptedModel([leaving]);
      vi.spyOn(leaving.module.get(AnalyticsAdapter), "isFeatureFlagEnabled").mockResolvedValue(
        true,
      );
      vi.spyOn(
        leaving.module.get(AnalyticsAdapter),
        "readEnvironmentFeatureFlag",
      ).mockResolvedValue({ isEnabled: true });
      const threadId = randomUUID();
      const turnId = randomUUID();
      await new AnswerClient(leaving, userId).ask(threadId, turnId).expect(200);
      await eventually(() => expect(calls).toHaveLength(1));
      calls[0].say("Unfinished");
      await new Promise((resolve) => setTimeout(resolve, 20));
      await leaving.application.close();

      expect(await storedTurn(turnId)).toMatchObject({
        state: "failed",
        failureReason: "interrupted",
        answer: [{ type: "text", text: "Unfinished" }],
      });
    });
  });

  it("tells the model to finish while it still has calls, and why it cannot go on", async () => {
    const { call, turnId } = await askOne();
    for (let use = 1; use < MAX_MODEL_CALLS; use++) call.use("search", { query: "light" });
    call.say("Done.").end();
    await ended(turnId);

    const steps = call.results.map(({ steps: told }) => told);
    expect(steps.slice(0, 7)).toEqual(Array(7).fill(undefined));
    expect(steps.slice(7)).toEqual([
      expect.stringContaining("3 times more"),
      expect.stringContaining("2 times more"),
      expect.stringContaining("once more"),
      expect.stringContaining("run out of steps"),
    ]);
  });

  describe("failing", () => {
    it("tries once more before any text, and gives the question back", async () => {
      const { turnId, call } = await askOne();
      call.fail(new AnswerModelError("provider_error"));
      await eventually(() => expect(calls).toHaveLength(2));
      expect(calls.map(({ request }) => request.maxCalls)).toEqual([12, 11]);
      calls[1].fail(new AnswerModelError("provider_error"));
      await ended(turnId);

      expect(calls).toHaveLength(2);
      expect(await storedTurn(turnId)).toMatchObject({
        state: "failed",
        failureReason: "provider_error",
        answer: [],
      });
      expect(await usageDay()).toMatchObject({ questions: 0 });
    });

    it.each([
      { reason: "provider_refused", text: "", canRetry: false, questions: 0 },
      { reason: "provider_error", text: "Half", canRetry: true, questions: 1 },
      { reason: "answer_too_long", text: "Half", canRetry: false, questions: 1 },
    ] as const)("does not try $reason again after '$text'", async (failure) => {
      const { threadId, turnId, call } = await askOne();
      if (failure.text) call.say(failure.text);
      call.fail(new AnswerModelError(failure.reason));
      await ended(turnId);

      const thread: SuperTestResponse<AssistantThread> = await one.thread(threadId);
      expect(thread.body.turns[0]).toMatchObject({
        state: "failed",
        failureReason: failure.reason,
        canRetry: failure.canRetry,
        answer: failure.text ? [{ type: "text", text: failure.text }] : [],
      });
      expect(calls).toHaveLength(1);
      expect(await usageDay()).toMatchObject({ questions: failure.questions });
    });

    it("cuts an answer at the maximum length", async () => {
      const { turnId, call } = await askOne();
      call.say("a".repeat(ANSWER_MAX_LENGTH + 5));
      await ended(turnId);
      expect(await storedTurn(turnId)).toMatchObject({
        failureReason: "answer_too_long",
        answer: [{ type: "text", text: "a".repeat(ANSWER_MAX_LENGTH) }],
      });
    });

    it("keeps an answer that ends exactly at the maximum length", async () => {
      const { turnId, call } = await askOne();
      call.say("a".repeat(ANSWER_MAX_LENGTH)).report(100, 0, 5_000).end();
      await ended(turnId);
      expect(await storedTurn(turnId)).toMatchObject({
        state: "succeeded",
        outputTokens: 5_000,
        isUsageEstimated: false,
      });
    });

    it("logs the provider's HTTP status and nothing it said", async () => {
      const logged = vi.spyOn(Logger.prototype, "warn");
      const { turnId, call } = await askOne();
      call.say("Half").fail(new AnswerModelError("provider_error", 403));
      await ended(turnId);
      expect(logged).toHaveBeenCalledWith({
        msg: "Answer failed",
        errorCode: "ASSISTANT_ANSWER_FAILED",
        turnId,
        reason: "provider_error",
        status: 403,
        error: "Error",
      });
    });

    it("ends an answer at the time limit", async () => {
      const real = globalThis.setTimeout;
      vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number) =>
        real(run, ms === TIME_LIMIT_MS ? 400 : ms)) as typeof setTimeout);
      const { turnId, call } = await askOne();
      call.say("Slow");
      await ended(turnId);
      expect(call.request.signal.aborted).toBe(true);
      expect(await storedTurn(turnId)).toMatchObject({
        failureReason: "time_limit",
        answer: [{ type: "text", text: "Slow" }],
      });
    });
  });

  describe("the daily allowance", () => {
    const startWith = (questions: number) =>
      first.database.insert(assistantUsageDays).values({
        userId,
        day: sql`(now() AT TIME ZONE 'UTC')::date`,
        questions,
      });

    it("refuses the 41st question, also when it arrives with the 40th", async () => {
      await startWith(39);
      const answers = await Promise.all([
        one.ask(randomUUID()).then(),
        two.ask(randomUUID()).then(),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 429]);
      const midnight = new Date();
      midnight.setUTCHours(24, 0, 0, 0);
      const limit = { limit: 40, resetsAt: midnight.toISOString() };
      expect(answers.find(({ status }) => status === 429)?.body).toMatchObject({
        data: { code: "ASSISTANT_DAILY_LIMIT", details: limit },
      });
      expect(await usageDay()).toMatchObject({ questions: 40 });
      // The refused question leaves no empty thread behind.
      expect(await first.database.select().from(assistantThreads)).toHaveLength(1);

      expect((await one.status().expect(200)).body).toEqual({
        isPaused: false,
        dailyQuestions: 40,
        questionsLeft: 0,
        resetsAt: limit.resetsAt,
        canMakeChanges: agentWritesEnabled,
      });
    });

    it("follows a changed payload on the next question", async () => {
      await startWith(40);
      await one.ask(randomUUID()).expect(429);
      settings.payload = { model: "gpt-6-3-astra", effort: "low", dailyQuestions: 41 };

      const { turnId, call } = await askOne();
      expect(call.request).toMatchObject({ model: "gpt-6-3-astra", effort: "low" });
      expect(await storedTurn(turnId)).toMatchObject({ model: "gpt-6-3-astra", effort: "low" });
    });

    it("counts the provider's tokens for the turn and for the day", async () => {
      const { turnId, call } = await askOne();
      call.say("Yes.").report(1_000, 400, 200).end();
      await ended(turnId);
      const usage = {
        inputTokens: 1_000,
        cachedInputTokens: 400,
        outputTokens: 200,
        // 600 × 1.10 + 400 × 0.055 + 200 × 5.50 USD per million
        costMicroUsd: 1_782,
      };
      expect(await storedTurn(turnId)).toMatchObject({ ...usage, isUsageEstimated: false });
      expect(await usageDay()).toMatchObject({ ...usage, questions: 1 });
    });

    it("adds an estimate for a first attempt that reported nothing", async () => {
      const { turnId, call } = await askOne();
      const characters = call.request.messages.reduce(
        (sum, { content }) => sum + content.length,
        0,
      );
      call.fail(new AnswerModelError("provider_error"));
      await eventually(() => expect(calls).toHaveLength(2));
      calls[1].say("Yes.").report(1_000, 400, 200).end();
      await ended(turnId);
      expect(await storedTurn(turnId)).toMatchObject({
        inputTokens: 1_000 + Math.ceil(characters / 4),
        outputTokens: 200,
        isUsageEstimated: true,
      });
    });
  });

  describe("paused answers", () => {
    it("refuses new questions, and everything else still works", async () => {
      const { threadId, turnId, call } = await askOne();
      settings = { isEnabled: false };

      const refused = await two.ask(threadId).expect(409);
      expect(refused.body).toMatchObject({ data: { code: "ASSISTANT_PAUSED" } });
      expect((await two.status().expect(200)).body).toMatchObject({ isPaused: true });
      await two.thread(threadId).expect(200);

      const { events, ended: over } = await two.watch(threadId, turnId);
      call.say("Finished anyway.").end();
      await over;
      expect(textOf(events)).toBe("Finished anyway.");
    });
  });

  it("says so when old logs could not be removed", async () => {
    const logged = vi.spyOn(Logger.prototype, "error");
    vi.spyOn(first.module.get(AssistantTurnRepository), "purgeLogs").mockResolvedValueOnce(lost);
    await first.module.get(AnswerLogRetentionService).purge();
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "ASSISTANT_CLEAN_UP_FAILED" }),
    );
  });

  it("saves nothing after the account is closed, and ends its stream", async () => {
    const { threadId, turnId, call } = await askOne();
    const { events, ended: over } = await two.watch(threadId, turnId);
    call.say("Before.");
    await eventually(() => expect(events).toHaveLength(1));

    await closeAccount();
    call.say("After.");
    await over;
    await eventually(() => expect(call.request.signal.aborted).toBe(true));

    expect(textOf(events)).toBe("Before.");
    expect(await first.database.select().from(assistantTurns)).toEqual([]);
    expect(await first.database.select().from(assistantTurnEvents)).toEqual([]);
    expect(await usageDay()).toBeUndefined();
  });
});
