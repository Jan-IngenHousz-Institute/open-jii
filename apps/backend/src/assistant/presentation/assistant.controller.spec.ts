import { getOpenAPIMeta } from "@orpc/openapi";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type {
  AssistantFeedback,
  AssistantThread,
  AssistantThreadSummary,
} from "@repo/api/domains/assistant/assistant.schema";
import type { PaginatedList } from "@repo/api/shared/listing";
import {
  assistantPreferences,
  assistantThreads,
  assistantTurns,
  assistantUsageDays,
  createSecondaryDatabase,
  eq,
  sql,
} from "@repo/database";
import type { Transaction } from "@repo/database";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import { assertSuccess } from "../../common/utils/fp-utils";
import { WEB_ORIGIN } from "../../test/assistant/answer-client";
import { useScriptedModel } from "../../test/assistant/scripted-model";
import { barrier } from "../../test/barrier";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { UserRepository } from "../../users/core/repositories/user.repository";
import { AssistantPreferencesRepository } from "../core/repositories/assistant-preferences.repository";
import { AssistantTurnRepository } from "../core/repositories/assistant-turn.repository";

const finished = { finishedAt: new Date(), leaseId: null, leaseExpiresAt: null };

type RouteName = keyof typeof contract.assistant;

// A valid body for every route, so a refusal is never a validation error in disguise.
const bodies: Record<RouteName, object | undefined> = {
  listThreads: undefined,
  getThread: undefined,
  renameThread: { title: "Leaf light" },
  deleteThread: undefined,
  recordFeedback: { answer: "yes" },
  getPreferences: undefined,
  updatePreferences: { allowChanges: true },
  sendQuestion: { turnId: randomUUID(), question: "Which plots dried out?" },
  watchTurn: undefined,
  stopTurn: undefined,
  getStatus: undefined,
};
const routes = z
  .array(z.enum(Object.keys(bodies) as RouteName[]))
  .parse(Object.keys(contract.assistant));
const threadRoutes = routes.filter(
  (name) =>
    // A question sent to a thread that does not exist starts it.
    name !== "sendQuestion" && getOpenAPIMeta(contract.assistant[name])?.path?.includes("{id}"),
);
const unsafeRoutes = routes.filter(
  (name) => getOpenAPIMeta(contract.assistant[name])?.method !== "GET",
);

describe("AssistantController", () => {
  const app = TestHarness.App;
  const cohort = new Set<string>();
  let userId: string;
  let otherId: string;

  beforeAll(() => app.setup());
  beforeEach(async () => {
    await app.beforeEach();
    userId = await app.createTestUser();
    otherId = await app.createTestUser();
    cohort.clear();
    cohort.add(userId).add(otherId);
    vi.spyOn(app.module.get(AnalyticsAdapter), "isFeatureFlagEnabled").mockImplementation(
      (flag, user) =>
        Promise.resolve(flag === FEATURE_FLAGS.RESEARCH_ASSISTANT && cohort.has(user.id)),
    );
    vi.spyOn(app.module.get(AnalyticsAdapter), "readEnvironmentFeatureFlag").mockResolvedValue({
      isEnabled: true,
    });
    useScriptedModel([app], (call) => call.say("Plots 3 and 5.").end());
  });
  afterEach(() => app.afterEach());
  afterAll(() => app.teardown());

  function send(
    name: RouteName,
    id: string = randomUUID(),
    body: object | null | undefined = bodies[name],
  ) {
    const route = contract.assistant[name];
    const method = z
      .enum(["get", "post", "put", "patch", "delete"])
      .parse(getOpenAPIMeta(route)?.method?.toLowerCase());
    const request = app[method](app.resolveOrpcPath(route, { id, turnId: id }));
    if (body) request.send(body);
    return request.set("Origin", WEB_ORIGIN);
  }

  /** The request a browser makes: the session cookie and no other credential. */
  const as = (user: string, ...request: Parameters<typeof send>) =>
    send(...request)
      .withAuth(user)
      .unset("Authorization")
      .set("Cookie", "test=mock");

  const claimTurn = (owner: string, threadId: string, title: string) =>
    app.module.get(AssistantTurnRepository).claim(
      owner,
      // One id for both, so a route of a turn needs no second one.
      { id: threadId, turnId: threadId, question: "Which plots dried out?" },
      title,
      { isPaused: false, model: "gpt-6-1-terra", effort: "medium", dailyQuestions: 40 },
      randomUUID(),
    );

  /** A thread whose first answer is still running. */
  async function createThread(owner: string, title = "Drought plots") {
    const id = randomUUID();
    assertSuccess(await claimTurn(owner, id, title));
    return id;
  }

  async function createFinishedThread(owner: string) {
    const id = await createThread(owner);
    await app.database
      .update(assistantTurns)
      .set({ ...finished, state: "succeeded" })
      .where(eq(assistantTurns.id, id));
    return id;
  }

  const storedThread = async (id: string) =>
    (await app.database.select().from(assistantThreads).where(eq(assistantThreads.id, id))).at(0);

  /** Runs `start` against what `hold` locked, and commits `hold` once `start` is waiting. */
  async function whileBlocked<T>(
    hold: (tx: Transaction) => Promise<unknown>,
    start: () => Promise<T>,
    waiting: number,
  ): Promise<T> {
    const blocker = createSecondaryDatabase();
    const held = barrier();
    const release = barrier();
    const holding = blocker.database.transaction(async (tx) => {
      await hold(tx);
      held.release();
      await release.wait;
    });
    try {
      await held.wait;
      const started = start();
      await waitForLocks(waiting).finally(release.release);
      return await started;
    } finally {
      release.release();
      await holding;
      await blocker.close();
    }
  }

  async function waitForLocks(expected: number) {
    await vi.waitFor(
      async () => {
        const [{ waiting }] = await app.database.execute<{ waiting: number }>(
          sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        expect(waiting).toBe(expected);
      },
      { timeout: 5000, interval: 20 },
    );
  }

  describe("access", () => {
    it.each(routes)("%s answers a researcher in the cohort", async (name) => {
      const id = await createFinishedThread(userId);
      const { status } = await as(userId, name, id);
      expect(status).toBe(getOpenAPIMeta(contract.assistant[name])?.successStatus);
    });

    it.each(routes)("%s refuses a researcher outside the cohort", async (name) => {
      const id = await createFinishedThread(userId);
      const before = await storedThread(id);
      cohort.delete(userId);

      const response = await as(userId, name, id).expect(403);

      expect(response.body).toMatchObject({
        message: "The assistant is not available for your account",
        code: "ASSISTANT_UNAVAILABLE",
      });
      expect(await storedThread(id)).toEqual(before);
      expect(await app.database.select().from(assistantPreferences)).toEqual([]);
    });

    it.each(routes)("%s refuses an API key and a bearer token", async (name) => {
      const id = await createFinishedThread(userId);
      const before = await storedThread(id);
      const key = { id: randomUUID(), key: randomUUID() };

      await send(name, id).withApiKey(userId, key).expect(403);
      await send(name, id).withApiKey(userId, key).set("Cookie", "test=mock").expect(403);
      await send(name, id).withAuth(userId).expect(403);
      await send(name, id).withAuth(userId).set("Cookie", "test=mock").expect(403);
      await send(name, id).withoutAuth().set("Authorization", "Bearer app-token").expect(401);

      expect(await storedThread(id)).toEqual(before);
      expect(await app.database.select().from(assistantPreferences)).toEqual([]);
    });

    it.each(unsafeRoutes)("%s refuses a request the web app did not make", async (name) => {
      const id = await createFinishedThread(userId);
      const before = await storedThread(id);

      for (const origin of ["https://docs.openjii.org", "null", ""]) {
        // A form can post text without a preflight, so the refusal cannot be left to CORS.
        await as(userId, name, id, null)
          .set({ Origin: origin, "Content-Type": "text/plain" })
          .send(JSON.stringify(bodies[name] ?? {}))
          .expect(403);
      }
      await as(userId, name, id).unset("Origin").expect(403);

      expect(await storedThread(id)).toEqual(before);
      expect(await app.database.select().from(assistantTurns)).toHaveLength(1);
      expect(await app.database.select().from(assistantPreferences)).toEqual([]);
    });

    it("refuses a session that was revoked while its cookie was still cached", async () => {
      const request = as(userId, "updatePreferences");
      const cached: unknown = await app.sessionLookup();
      app.sessionLookup.mockResolvedValueOnce(cached as never).mockResolvedValueOnce(null);

      await request.expect(403);
      expect(await app.database.select().from(assistantPreferences)).toEqual([]);
    });
  });

  describe("threads", () => {
    it("lists only the researcher's own threads, newest use first, a page at a time", async () => {
      const oldest = await createThread(userId, "Oldest");
      const newest = await createThread(userId, "Newest");
      const middle = await createThread(userId, "Middle");
      await createThread(otherId, "Someone else's");
      const usedAt = { [oldest]: 1, [middle]: 2, [newest]: 3 };
      for (const [id, day] of Object.entries(usedAt)) {
        await app.database
          .update(assistantThreads)
          .set({ lastUsedAt: new Date(Date.UTC(2026, 0, day)) })
          .where(eq(assistantThreads.id, id));
      }

      const first: SuperTestResponse<PaginatedList<AssistantThreadSummary>> = await as(
        userId,
        "listThreads",
      ).query({ page: 1, pageSize: 2 });
      expect(first.body).toEqual({
        items: [
          { id: newest, title: "Newest", lastUsedAt: "2026-01-03T00:00:00.000Z" },
          { id: middle, title: "Middle", lastUsedAt: "2026-01-02T00:00:00.000Z" },
        ],
        page: 1,
        pageSize: 2,
        totalPages: 2,
        totalCount: 3,
      });

      const rest: SuperTestResponse<PaginatedList<AssistantThreadSummary>> = await as(
        userId,
        "listThreads",
      ).query({ page: 2, pageSize: 2 });
      expect(rest.body.items.map(({ title }) => title)).toEqual(["Oldest"]);

      const others: SuperTestResponse<PaginatedList<AssistantThreadSummary>> = await as(
        otherId,
        "listThreads",
      );
      expect(others.body.items.map(({ title }) => title)).toEqual(["Someone else's"]);
    });

    it.each(threadRoutes)("%s treats someone else's thread as missing", async (name) => {
      const id = await createFinishedThread(otherId);
      const before = await storedThread(id);

      const theirs = await as(userId, name, id).expect(404);
      const missing = await as(userId, name, randomUUID()).expect(404);

      expect(theirs.body).toEqual(missing.body);
      expect(await storedThread(id)).toEqual(before);
    });

    it("returns every turn in order, with the reason a failed one stopped", async () => {
      const threadId = await createThread(userId);
      const finishedAt = new Date(Date.UTC(2026, 0, 2));
      const text = [
        { type: "text", text: "Plots 3 " },
        { type: "text", text: "and 5." },
      ];
      await app.database
        .update(assistantTurns)
        .set({ ...finished, state: "failed", failureReason: "time_limit", finishedAt })
        .where(eq(assistantTurns.id, threadId));
      const turn = { threadId, model: "test", effort: "medium", finishedAt };
      const running = {
        state: "running",
        finishedAt: null,
        leaseId: randomUUID(),
        leaseExpiresAt: new Date(Date.now() + 60_000),
      } as const;
      await app.database.insert(assistantTurns).values([
        { ...turn, id: randomUUID(), position: 4, question: "Fourth", ...running },
        {
          ...turn,
          id: randomUUID(),
          position: 3,
          question: "Third",
          state: "succeeded",
          answer: text,
        },
        {
          ...turn,
          id: randomUUID(),
          position: 2,
          question: "Second",
          state: "stopped",
          answer: [text[0]],
        },
      ]);

      const response: SuperTestResponse<AssistantThread> = await as(userId, "getThread", threadId);
      const { body } = response;

      expect(body).toMatchObject({ id: threadId, title: "Drought plots", feedback: null });
      expect(
        body.turns.map(({ question, state, failureReason, answer }) => [
          question,
          state,
          failureReason,
          answer,
        ]),
      ).toEqual([
        ["Which plots dried out?", "failed", "time_limit", []],
        ["Second", "stopped", null, [text[0]]],
        ["Third", "succeeded", null, text],
        ["Fourth", "running", null, []],
      ]);
      expect(body.turns.map((item) => item.finishedAt)).toEqual([
        finishedAt.toISOString(),
        finishedAt.toISOString(),
        finishedAt.toISOString(),
        null,
      ]);
    });

    it("never shows a thread that is being deleted without its turns", async () => {
      const id = await createFinishedThread(userId);
      const response = await whileBlocked(
        async (tx) => {
          await tx.execute(sql`LOCK TABLE assistant_turns IN ACCESS EXCLUSIVE MODE`);
          await tx.delete(assistantThreads).where(eq(assistantThreads.id, id));
        },
        async () => as(userId, "getThread", id),
        1,
      );
      expect(response.status).toBe(404);
    });

    it.each([
      { state: "failed" },
      { state: "stopped", failureReason: "interrupted" },
      { state: "succeeded", finishedAt: null },
      { state: "running" },
      { state: "running", finishedAt: null },
      { state: "succeeded", leaseId: randomUUID() },
    ] as const)("cannot store a turn as $state that contradicts itself", async (columns) => {
      const threadId = await createFinishedThread(userId);
      const turn = {
        id: randomUUID(),
        threadId,
        position: 2,
        question: "Why?",
        model: "test",
        effort: "medium",
      };
      await expect(
        app.database.insert(assistantTurns).values({ ...turn, finishedAt: new Date(), ...columns }),
      ).rejects.toMatchObject({ cause: { code: "23514" } });
    });

    it("renames with a trimmed title and leaves the last use alone", async () => {
      const threadId = await createThread(userId);
      const before = await storedThread(threadId);

      const renamed = await as(userId, "renameThread", threadId, {
        title: `  ${"a".repeat(120)}  `,
      }).expect(200);

      expect(renamed.body).toEqual({
        id: threadId,
        title: "a".repeat(120),
        lastUsedAt: before?.lastUsedAt.toISOString(),
      });
      for (const title of ["", "   ", "a\u0000b", "a".repeat(121)]) {
        await as(userId, "renameThread", threadId, { title }).expect(400);
      }
      expect((await storedThread(threadId))?.title).toBe("a".repeat(120));
    });

    it("deletes a thread with its turns and nothing else", async () => {
      const threadId = await createThread(userId);
      const kept = await createThread(userId);

      await as(userId, "deleteThread", threadId).expect(204);

      await as(userId, "getThread", threadId).expect(404);
      const turns = await app.database.select().from(assistantTurns);
      expect(turns.map((turn) => turn.threadId)).toEqual([kept]);
    });
  });

  describe("feedback", () => {
    it("keeps the first answer and returns it to every later call", async () => {
      const id = await createFinishedThread(userId);

      const saved: SuperTestResponse<AssistantFeedback> = await as(userId, "recordFeedback", id, {
        answer: "no",
        improvement: "  Name the plots  ",
      }).expect(200);
      const first = saved.body;
      expect(first).toMatchObject({ answer: "no", improvement: "Name the plots" });

      const later = await as(userId, "recordFeedback", id, { answer: "yes" }).expect(200);
      expect(later.body).toEqual(first);
      const thread = await as(userId, "getThread", id).expect(200);
      expect(thread.body).toMatchObject({ feedback: first });
    });

    it("stores one of two answers sent at the same moment and gives both callers that one", async () => {
      const id = await createFinishedThread(userId);
      const answers = await whileBlocked(
        (tx) => tx.execute(sql`SELECT id FROM assistant_threads WHERE id = ${id} FOR UPDATE`),
        () =>
          Promise.all([
            as(userId, "recordFeedback", id, { answer: "yes", improvement: "Shorter" }).then(),
            as(userId, "recordFeedback", id, { answer: "no", improvement: "Longer" }).then(),
          ]),
        2,
      );

      expect(answers.map(({ status }) => status)).toEqual([200, 200]);
      expect(answers[0].body).toEqual(answers[1].body);
      const stored = await storedThread(id);
      expect(answers[0].body).toEqual({
        answer: stored?.feedback,
        improvement: stored?.feedbackImprovement,
        answeredAt: stored?.feedbackAt?.toISOString(),
      });
    });

    it("waits for a finished turn", async () => {
      const threadId = await createThread(userId);
      await as(userId, "recordFeedback", threadId).expect(409);
      expect((await storedThread(threadId))?.feedback).toBeNull();
    });

    it.each([
      { answer: "dismissed", improvement: "Shorter" },
      { answer: "yes", improvement: "a".repeat(1001) },
      { answer: "yes", improvement: "a\u0000b" },
      { answer: "maybe" },
    ])("rejects invalid feedback %#", async (body) => {
      const id = await createFinishedThread(userId);
      await as(userId, "recordFeedback", id, body).expect(400);
      expect((await storedThread(id))?.feedback).toBeNull();
    });

    it("remembers a dismissal", async () => {
      const id = await createFinishedThread(userId);
      const dismissed = await as(userId, "recordFeedback", id, { answer: "dismissed" }).expect(200);
      expect(dismissed.body).toMatchObject({ answer: "dismissed", improvement: null });
    });
  });

  describe("preferences", () => {
    const changes = async (user: string) =>
      (await as(user, "getPreferences").expect(200)).body as unknown;

    it("keeps changes off until the researcher turns them on, for that researcher only", async () => {
      expect(await changes(userId)).toEqual({ allowChanges: false });

      const on = await as(userId, "updatePreferences", "", { allowChanges: true }).expect(200);
      expect(on.body).toEqual({ allowChanges: true });
      expect(await changes(userId)).toEqual({ allowChanges: true });
      expect(await changes(otherId)).toEqual({ allowChanges: false });

      await as(userId, "updatePreferences", "", { allowChanges: false }).expect(200);
      expect(await changes(userId)).toEqual({ allowChanges: false });
    });
  });

  describe("account closure", () => {
    const close = (database = app.database) =>
      database.transaction((tx) => app.module.get(UserRepository).delete(tx, userId));
    const savePreference = () =>
      app.module.get(AssistantPreferencesRepository).save(userId, { allowChanges: true });
    const startThread = () => claimTurn(userId, randomUUID(), "Late");
    const left = async () => ({
      threads: await app.database.select().from(assistantThreads),
      turns: await app.database.select().from(assistantTurns),
      preferences: await app.database.select().from(assistantPreferences),
      days: await app.database.select().from(assistantUsageDays),
    });
    const nothing = { threads: [], turns: [], preferences: [], days: [] };

    it("removes the closed account's assistant data and keeps everyone else's", async () => {
      const id = await createFinishedThread(userId);
      await as(userId, "recordFeedback", id).expect(200);
      await as(userId, "updatePreferences").expect(200);
      const kept = await createFinishedThread(otherId);
      await as(otherId, "updatePreferences").expect(200);

      await app
        .delete(app.resolveOrpcPath(contract.users.deleteUser, { id: userId }))
        .withAuth(userId)
        .expect(204);

      const { threads, turns, preferences, days } = await left();
      expect(threads.map((thread) => thread.id)).toEqual([kept]);
      expect(turns.map((turn) => turn.threadId)).toEqual([kept]);
      expect(preferences.map((row) => row.userId)).toEqual([otherId]);
      expect(days.map((row) => row.userId)).toEqual([otherId]);
    });

    it.each([
      ["thread", startThread],
      ["preference", savePreference],
    ])("refuses a %s that arrives while the account is closing", async (_, write) => {
      const closing = createSecondaryDatabase();
      const closed = barrier();
      const commit = barrier();
      const closure = closing.database.transaction(async (tx) => {
        await app.module.get(UserRepository).delete(tx, userId);
        closed.release();
        await commit.wait;
      });
      try {
        await closed.wait;
        const late = write();
        await waitForLocks(1).finally(commit.release);
        await closure;

        expect(await late).toMatchObject({ error: { statusCode: 403 } });
        expect(await left()).toEqual(nothing);
      } finally {
        commit.release();
        await closure;
        await closing.close();
      }
    });

    it.each([
      // The thread row is in by the time its first turn waits for this lock.
      ["thread", startThread, "assistant_turns"],
      ["preference", savePreference, "assistant_preferences"],
    ])("sweeps up a %s still being saved when the closure starts", async (_, write, table) => {
      const [written] = await whileBlocked(
        (tx) => tx.execute(sql`LOCK TABLE ${sql.identifier(table)} IN SHARE MODE`),
        async () => {
          const saving = write();
          await waitForLocks(1);
          return Promise.all([saving, close()]);
        },
        2,
      );

      assertSuccess(written as Awaited<ReturnType<typeof startThread>>);
      expect(await left()).toEqual(nothing);
    });
  });
});
