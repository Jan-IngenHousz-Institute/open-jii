import { createSecondaryDatabase, eq, newsletterOperations, sql, users } from "@repo/database";
import type { DatabaseInstance, Transaction } from "@repo/database";

import { assertSuccess } from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { DeleteUserUseCase } from "../../../users/application/use-cases/delete-user/delete-user";
import { NewsletterOperationRepository } from "./newsletter-operation.repository";

const A = "amara@knust.edu.gh";
const B = "amara@wur.nl";
const C = "amara@uu.nl";
const LEASE_MS = 60_000;

function gate() {
  let release!: () => void;
  let reached!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const held = new Promise<void>((resolve) => {
    reached = resolve;
  });
  return { release, reached, released, held };
}

describe("NewsletterOperationRepository", () => {
  const testApp = TestHarness.App;
  let operations: NewsletterOperationRepository;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    operations = testApp.module.get(NewsletterOperationRepository);
  });

  afterEach(() => {
    testApp.afterEach();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const rows = (database: DatabaseInstance = testApp.database) =>
    database.select().from(newsletterOperations).orderBy(newsletterOperations.seq);

  const setEmail = (userId: string, email: string) =>
    testApp.database.update(users).set({ email }).where(eq(users.id, userId));

  const backendPidOf = async (database: DatabaseInstance) => {
    const [{ pid }] = await database.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
    return Number(pid);
  };

  /** Waits until that backend, and no other, is waiting on a lock. */
  const waitUntilBlocked = async (pid: number, observer: DatabaseInstance) => {
    for (let attempt = 0; attempt < 60; attempt++) {
      const [{ waiting }] = await observer.execute<{ waiting: number }>(
        sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE pid = ${pid} AND wait_event_type = 'Lock'`,
      );
      if (Number(waiting) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`backend ${pid} never blocked`);
  };

  /** Waits until some backend is waiting on a lock that backend holds, whichever pooled connection it is. */
  const waitUntilBlockedBehind = async (holderPid: number, observer: DatabaseInstance) => {
    for (let attempt = 0; attempt < 60; attempt++) {
      const [{ waiting }] = await observer.execute<{ waiting: number }>(
        sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE ${holderPid} = ANY(pg_blocking_pids(pid))`,
      );
      if (Number(waiting) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`nothing ever waited behind backend ${holderPid}`);
  };

  describe("the move an address change owes", () => {
    it("is written in the transaction that changes the address, and rolls back with it", async () => {
      const userId = await testApp.createTestUser({ email: A });
      const changer = createSecondaryDatabase();
      try {
        const change = gate();
        let inside: unknown[] = [];
        const changing = changer.database
          .transaction(async (tx) => {
            await tx.update(users).set({ email: B }).where(eq(users.id, userId));
            inside = await tx.select().from(newsletterOperations);
            change.reached();
            await change.released;
            tx.rollback();
          })
          .catch(() => undefined);
        await change.held;

        expect(inside).toEqual([
          expect.objectContaining({ kind: "move", userId, address: A, toAddress: B }),
        ]);
        expect(await rows()).toEqual([]);
        change.release();
        await changing;
        expect(await rows()).toEqual([]);
      } finally {
        await changer.close();
      }
    });

    it("is not written for a first address, a change of case, or the stand-in a deleted account gets", async () => {
      const userId = await testApp.createTestUser({ email: "0000-0002-1825-0097" });

      await setEmail(userId, A);
      await setEmail(userId, A.toUpperCase());
      await setEmail(userId, `deleted-${userId}@example.com`);
      await setEmail(userId, B);
      expect(await rows()).toEqual([]);

      await setEmail(userId, C);
      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "move", address: B, toAddress: C }),
      ]);
    });

    it("is not written by the deletion's own scrub of the address", async () => {
      const userId = await testApp.createTestUser({ email: A });

      assertSuccess(await testApp.module.get(DeleteUserUseCase).execute(userId));

      expect((await rows()).map(({ kind, address }) => [kind, address])).toEqual([["erase", A]]);
    });

    it("never comes from a closed account, whose address cannot change but to its stand-in", async () => {
      const userId = await testApp.createTestUser({ email: A, deletedAt: new Date() });

      await expect(setEmail(userId, B)).rejects.toThrow();
      await setEmail(userId, `deleted-${userId}@example.com`);

      const [account] = await testApp.database
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId));
      expect(account.email).toBe(`deleted-${userId}@example.com`);
      expect(await rows()).toEqual([]);
    });

    it("outlives its account row, so an erasure still owed is not lost with it", async () => {
      const [user] = await testApp.database
        .insert(users)
        .values({ name: "Amara Mensah", email: A })
        .returning();
      await setEmail(user.id, B);

      await testApp.database.delete(users).where(eq(users.id, user.id));

      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "move", userId: null, address: A, toAddress: B }),
      ]);
    });
  });

  /**
   * Racing two calls directly proves nothing, since they can serialize themselves by accident.
   * One side holds its transaction open, and the other must stop, or must not.
   */
  describe("on two connections", () => {
    let first: { database: DatabaseInstance; close: () => Promise<void> };
    let second: { database: DatabaseInstance; close: () => Promise<void> };

    beforeEach(() => {
      first = createSecondaryDatabase();
      second = createSecondaryDatabase();
    });

    afterEach(async () => {
      await first.close();
      await second.close();
    });

    const signUps = async (...addresses: string[]) => {
      const ids: string[] = [];
      for (const address of addresses) {
        const written = await operations.writeSignUp(address);
        assertSuccess(written);
        ids.push(written.value);
      }
      return ids;
    };

    it("does not let a later row on a shared address be claimed while an earlier one is pending", async () => {
      const [onA, laterOnA, onC] = await signUps(A, A, C);
      const one = new NewsletterOperationRepository(first.database);
      const other = new NewsletterOperationRepository(second.database);

      const taken = await one.claimDue(LEASE_MS);
      assertSuccess(taken);
      expect(taken.value?.id).toBe(onA);
      const next = await other.claimDue(LEASE_MS);
      assertSuccess(next);
      expect(next.value?.id).toBe(onC);
      const none = await other.claimDue(LEASE_MS);
      assertSuccess(none);
      expect(none.value).toBeNull();

      if (taken.value) assertSuccess(await one.finish(taken.value));
      const freed = await other.claimDue(LEASE_MS);
      assertSuccess(freed);
      expect(freed.value?.id).toBe(laterOnA);
    });

    it("never hands one row to two runners, and the second does not wait for the first", async () => {
      const [onA, , onC] = await signUps(A, A, C);
      const claim = gate();
      let firstClaim: string | undefined;
      const holding = first.database.transaction(async (tx) => {
        const taken = await new NewsletterOperationRepository(
          tx as unknown as DatabaseInstance,
        ).claimDue(LEASE_MS);
        assertSuccess(taken);
        firstClaim = taken.value?.id;
        claim.reached();
        await claim.released;
      });
      await claim.held;

      const racing = await Promise.race([
        new NewsletterOperationRepository(second.database).claimDue(LEASE_MS),
        new Promise<"blocked">((resolve) => setTimeout(() => resolve("blocked"), 2_000)),
      ]);
      claim.release();
      await holding;

      expect(firstClaim).toBe(onA);
      expect(racing).not.toBe("blocked");
      if (racing !== "blocked") {
        assertSuccess(racing);
        expect(racing.value?.id).toBe(onC);
      }
    });

    it("makes a second writer on an address wait for the first, so they commit in their order", async () => {
      const write = gate();
      const pausing = {
        transaction: (run: (tx: Transaction) => Promise<unknown>) =>
          first.database.transaction(async (tx) => {
            const value = await run(tx);
            write.reached();
            await write.released;
            return value;
          }),
      } as unknown as DatabaseInstance;
      const firstWrite = new NewsletterOperationRepository(pausing).writeSignUp(A);
      await write.held;

      const secondPid = await backendPidOf(second.database);
      const secondWrite = new NewsletterOperationRepository(second.database).writeSignUp(A);
      await waitUntilBlocked(secondPid, testApp.database);
      write.release();
      const [one, two] = await Promise.all([firstWrite, secondWrite]);

      assertSuccess(one);
      assertSuccess(two);
      expect((await rows()).map(({ id }) => id)).toEqual([one.value, two.value]);
    });

    /** A writer that has locked A and written its row, held open on the first connection. */
    async function holdWriterOn(address: string) {
      const write = gate();
      const pausing = {
        transaction: (run: (tx: Transaction) => Promise<unknown>) =>
          first.database.transaction(async (tx) => {
            const value: unknown = await run(tx);
            write.reached();
            await write.released;
            return value;
          }),
      } as unknown as DatabaseInstance;
      const writing = new NewsletterOperationRepository(pausing).writeSignUp(address);
      await write.held;
      return { release: write.release, writing };
    }

    it("makes the switch's writer wait for a writer on the account's address", async () => {
      const userId = await testApp.createTestUser({ email: A });
      const held = await holdWriterOn(A);

      const secondPid = await backendPidOf(second.database);
      const choosing = new NewsletterOperationRepository(second.database).writeChoice(
        userId,
        "unsubscribe",
      );
      await waitUntilBlocked(secondPid, testApp.database);
      held.release();
      assertSuccess(await held.writing);
      assertSuccess(await choosing);

      expect((await rows()).map(({ kind }) => kind)).toEqual(["subscribe_pending", "unsubscribe"]);
    });

    it("makes the deletion's erasure wait for a writer on the account's address", async () => {
      const userId = await testApp.createTestUser({ email: A });
      const held = await holdWriterOn(A);

      const secondPid = await backendPidOf(second.database);
      const erasing = second.database.transaction((tx) =>
        new NewsletterOperationRepository(second.database).writeErasure(tx, userId, A),
      );
      await waitUntilBlocked(secondPid, testApp.database);
      held.release();
      assertSuccess(await held.writing);
      await erasing;

      expect((await rows()).map(({ kind }) => kind)).toEqual(["subscribe_pending", "erase"]);
    });

    it("writes no cleanup for an old address taken over while the switch waited for its lock", async () => {
      const userId = await testApp.createTestUser({ email: B });
      const newcomer = await testApp.createTestUser({ email: A });
      await testApp.database.insert(newsletterOperations).values({
        kind: "move",
        userId,
        address: A,
        toAddress: B,
        status: "failed",
      });
      const takeOver = gate();
      const pausing = {
        transaction: (run: (tx: Transaction) => Promise<unknown>) =>
          first.database.transaction(async (tx) => {
            const value: unknown = await run(tx);
            takeOver.reached();
            await takeOver.released;
            return value;
          }),
      } as unknown as DatabaseInstance;
      const takingOver = new NewsletterOperationRepository(pausing).takeOverFor({
        address: A,
        seq: 0,
        userId: newcomer,
      });
      await takeOver.held;

      const secondPid = await backendPidOf(second.database);
      const choosing = new NewsletterOperationRepository(second.database).writeChoice(
        userId,
        "unsubscribe",
      );
      await waitUntilBlocked(secondPid, testApp.database);
      takeOver.release();
      assertSuccess(await takingOver);
      assertSuccess(await choosing);

      expect((await rows()).map(({ kind, address }) => [kind, address])).toEqual([
        ["unsubscribe", B],
      ]);
    });

    it("makes a writer on an address wait for an address change writing its move", async () => {
      const userId = await testApp.createTestUser({ email: A });
      const change = gate();
      const changing = first.database.transaction(async (tx) => {
        await tx.update(users).set({ email: B }).where(eq(users.id, userId));
        change.reached();
        await change.released;
      });
      await change.held;

      const secondPid = await backendPidOf(second.database);
      const signUp = new NewsletterOperationRepository(second.database).writeSignUp(A);
      await waitUntilBlocked(secondPid, testApp.database);
      change.release();
      await changing;
      assertSuccess(await signUp);

      expect((await rows()).map(({ kind }) => kind)).toEqual(["move", "subscribe_pending"]);
    });
  });

  describe("the account's deletion against an address change, observed from a third connection", () => {
    let changer: { database: DatabaseInstance; close: () => Promise<void> };
    let observer: { database: DatabaseInstance; close: () => Promise<void> };

    beforeEach(() => {
      changer = createSecondaryDatabase();
      observer = createSecondaryDatabase();
    });

    afterEach(async () => {
      await changer.close();
      await observer.close();
    });

    /** Pauses the deletion inside its transaction, right where it writes the erasures. */
    function pauseAtErasure() {
      const erasure = gate();
      const writeErasure = operations.writeErasure.bind(
        operations,
      ) as NewsletterOperationRepository["writeErasure"];
      vi.spyOn(operations, "writeErasure").mockImplementationOnce(async (...args) => {
        erasure.reached();
        await erasure.released;
        return writeErasure(...args);
      });
      return erasure;
    }

    it("waits for a change made first, then erases both addresses in its own transaction", async () => {
      const userId = await testApp.createTestUser({ email: A });
      const changerPid = await backendPidOf(changer.database);
      const change = gate();
      const changing = changer.database.transaction(async (tx) => {
        await tx.update(users).set({ email: B }).where(eq(users.id, userId));
        change.reached();
        await change.released;
      });
      await change.held;
      const erasure = pauseAtErasure();

      const deleting = testApp.module.get(DeleteUserUseCase).execute(userId);
      await waitUntilBlockedBehind(changerPid, observer.database);
      change.release();
      await changing;
      await erasure.held;

      // Mid-deletion: from outside, the account is still open and is owed no erasure yet.
      const [seen] = await observer.database
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId));
      expect(seen.email).toBe(B);
      expect((await rows(observer.database)).map(({ kind, address }) => [kind, address])).toEqual([
        ["move", A],
      ]);

      erasure.release();
      assertSuccess(await deleting);
      expect((await rows()).map(({ kind, address }) => [kind, address])).toEqual([
        ["move", A],
        ["erase", B],
        ["erase", A],
      ]);
    });

    it("refuses a change that waited behind it, so the closed account keeps its stand-in", async () => {
      const userId = await testApp.createTestUser({ email: A });
      const erasure = pauseAtErasure();
      const deleting = testApp.module.get(DeleteUserUseCase).execute(userId);
      await erasure.held;

      const changerPid = await backendPidOf(changer.database);
      const changing = changer.database
        .update(users)
        .set({ email: B, emailVerified: true })
        .where(eq(users.id, userId))
        .then(
          () => "changed",
          () => "refused",
        );
      await waitUntilBlocked(changerPid, observer.database);
      erasure.release();
      assertSuccess(await deleting);

      expect(await changing).toBe("refused");
      const [account] = await testApp.database
        .select({ email: users.email, emailVerified: users.emailVerified })
        .from(users)
        .where(eq(users.id, userId));
      expect(account).toEqual({ email: `deleted-${userId}@example.com`, emailVerified: false });
      expect((await rows()).map(({ kind, address }) => [kind, address])).toEqual([["erase", A]]);
    });
  });
});
