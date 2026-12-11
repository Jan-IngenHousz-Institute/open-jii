import { Logger } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createHash } from "crypto";
import { createServer } from "http";
import type { IncomingMessage, Server, ServerResponse } from "http";
import { StatusCodes } from "http-status-codes";
import { inspect } from "node:util";

import { contract } from "@repo/api/contract";
import { eq, newsletterOperations, users } from "@repo/database";

import { MailchimpConfigService } from "../common/modules/mailchimp/config/config.service";
import { MailchimpAdapter } from "../common/modules/mailchimp/mailchimp.adapter";
import { AppError, failure } from "../common/utils/fp-utils";
import { NotificationOutboxWorker } from "../notifications/application/services/notification-outbox.worker";
import { TestHarness } from "../test/test-harness";
import { CarryEmailChangeUseCase } from "../users/application/use-cases/carry-email-change/carry-email-change";
import { DeleteUserUseCase } from "../users/application/use-cases/delete-user/delete-user";
import { NewsletterQueueWorker } from "./application/services/newsletter-queue.worker";
import { NewsletterRequestService } from "./application/services/newsletter-request.service";
import { NewsletterOperationRepository } from "./core/repositories/newsletter-operation.repository";

const A = "amara@knust.edu.gh";
const B = "amara@wur.nl";
const C = "amara@uu.nl";
const AUDIENCE = "audience";

const hash = (email: string) => createHash("md5").update(email.trim().toLowerCase()).digest("hex");
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Kind = "GET" | "RENAME" | "SUBSCRIBE" | "UNSUBSCRIBE" | "CLASSIFY" | "DELETE" | "TAGS";

/**
 * Mailchimp's members by address hash, with its rules as the adapter models them: a rename needs
 * a member at the old address and none at the new one, a member that unsubscribed cannot be
 * subscribed directly, and a deleted address is forgotten for good. A PATCH names what it does:
 * an address is a rename, a status an unsubscribe, and anything else only classifies the
 * member. `hold` keeps the next request of a kind waiting until released; `fail` answers the
 * next ones with a status, or with no answer at all.
 */
class MailchimpStub {
  readonly members = new Map<string, string>();
  readonly forgotten = new Set<string>();
  readonly requests: string[] = [];
  private readonly failures: { kind: Kind; status: number | "unreachable"; times: number }[] = [];
  private readonly holds: { kind: Kind; arrived: () => void; released: Promise<void> }[] = [];
  private readonly releases: (() => void)[] = [];
  private server: Server | null = null;

  async start(): Promise<string> {
    this.server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        void this.answer(request, Buffer.concat(chunks).toString(), response);
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(0, "127.0.0.1", resolve));
    const address = this.server.address();
    if (address === null || typeof address === "string") throw new Error("No port");
    return `http://127.0.0.1:${address.port}/3.0`;
  }

  async stop(): Promise<void> {
    for (const release of this.releases) release();
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  fail(kind: Kind, status: number | "unreachable", times = 1): void {
    this.failures.push({ kind, status, times });
  }

  hold(kind: Kind): { arrived: Promise<void>; release: () => void } {
    let arrived!: () => void;
    let release!: () => void;
    const arrival = new Promise<void>((resolve) => {
      arrived = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.holds.push({ kind, arrived, released });
    this.releases.push(release);
    return { arrived: arrival, release };
  }

  of(kind: Kind): string[] {
    return this.requests.filter((line) => line.startsWith(`${kind} `));
  }

  private async answer(request: IncomingMessage, raw: string, response: ServerResponse) {
    // /3.0/lists/<audience>/members/<hash>[/actions/<action> | /tags]
    const [, , , , , member, action] = (request.url ?? "").split("/");
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const send = (status: number, payload?: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(payload === undefined ? undefined : JSON.stringify(payload));
    };
    const kind: Kind =
      request.method === "GET"
        ? "GET"
        : request.method === "PUT"
          ? "SUBSCRIBE"
          : request.method === "POST"
            ? action === "tags"
              ? "TAGS"
              : "DELETE"
            : typeof body.email_address === "string"
              ? "RENAME"
              : typeof body.status === "string"
                ? "UNSUBSCRIBE"
                : "CLASSIFY";
    this.requests.push(
      kind === "SUBSCRIBE" ? `${kind} ${member} ${String(body.status)}` : `${kind} ${member}`,
    );

    const held = this.holds.findIndex((hold) => hold.kind === kind);
    if (held >= 0) {
      const [hold] = this.holds.splice(held, 1);
      hold.arrived();
      await hold.released;
    }

    const failing = this.failures.find((entry) => entry.kind === kind && entry.times > 0);
    if (failing) {
      failing.times -= 1;
      if (failing.status === "unreachable") {
        request.socket.destroy();
        return;
      }
      return send(failing.status, { title: "Stand-in failure" });
    }

    const status = this.members.get(member);
    switch (kind) {
      case "GET":
        return status ? send(200, { status }) : send(404, { status: 404 });
      case "RENAME": {
        const to = hash(String(body.email_address));
        if (status === undefined) return send(404, { status: 404 });
        if (this.members.has(to)) return send(400, { title: "Member Exists" });
        this.members.delete(member);
        this.members.set(to, status);
        return send(200, {});
      }
      case "SUBSCRIBE":
        if (this.forgotten.has(member)) {
          return send(400, { title: "Forgotten Email Not Subscribed" });
        }
        if (status === "unsubscribed" && body.status === "subscribed") {
          return send(400, { title: "Member In Compliance State" });
        }
        this.members.set(member, String(body.status));
        return send(200, {});
      case "UNSUBSCRIBE":
        if (status === undefined) return send(404, { status: 404 });
        this.members.set(member, "unsubscribed");
        return send(200, {});
      case "CLASSIFY":
        return status === undefined ? send(404, { status: 404 }) : send(200, {});
      case "DELETE":
        if (status === undefined) return send(404, { status: 404 });
        this.members.delete(member);
        this.forgotten.add(member);
        return send(204);
      case "TAGS":
        return send(204);
    }
  }
}

describe("the newsletter queue, against Mailchimp's rules", () => {
  const testApp = TestHarness.App;
  let stub: MailchimpStub;
  let config: MailchimpConfigService;
  let userId: string;
  let address: string;
  let worker: NewsletterQueueWorker;
  let requests: NewsletterRequestService;
  let operations: NewsletterOperationRepository;
  let workerTimings: NewsletterQueueWorker["timings"];
  let requestTimings: NewsletterRequestService["timings"];
  let logs: { level: string; entry: unknown }[];
  let client = 0;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    stub = new MailchimpStub();
    const baseUrl = await stub.start();
    config = testApp.module.get(MailchimpConfigService);
    vi.spyOn(config, "isConfigured", "get").mockReturnValue(true);
    vi.spyOn(config, "apiKey", "get").mockReturnValue("test-key");
    vi.spyOn(config, "audienceId", "get").mockReturnValue(AUDIENCE);
    vi.spyOn(config, "baseUrl", "get").mockReturnValue(baseUrl);
    vi.spyOn(testApp.module.get(NotificationOutboxWorker), "nudge").mockImplementation(
      () => undefined,
    );
    worker = testApp.module.get(NewsletterQueueWorker);
    requests = testApp.module.get(NewsletterRequestService);
    operations = testApp.module.get(NewsletterOperationRepository);
    workerTimings = worker.timings;
    requestTimings = requests.timings;
    worker.timings = { ...workerTimings, retryWaitsMs: [0, 0, 0, 0], outageRetryMs: 60_000 };
    requests.timings = { requestWaitMs: 5_000, pollMs: 20 };
    logs = [];
    for (const level of ["log", "warn", "error", "debug", "verbose"] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((entry: unknown) => {
        logs.push({ level, entry });
      });
    }
    address = A;
    userId = await testApp.createTestUser({ email: A });
  });

  afterEach(async () => {
    await stub.stop();
    await vi.waitFor(async () =>
      expect((await rows()).filter((row) => row.claimedAt !== null)).toEqual([]),
    );
    expect(inspect(logs, { depth: 10 })).not.toMatch(/amara@/);
    worker.timings = workerTimings;
    requests.timings = requestTimings;
    testApp.afterEach();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const rows = () =>
    testApp.database.select().from(newsletterOperations).orderBy(newsletterOperations.seq);

  /** What an account keeps when its cleanup left its contact at an old address. */
  const owedAt = (address: string, account = userId): unknown =>
    expect.objectContaining({ kind: "unsubscribe", status: "owed", address, userId: account });

  const logged = (msg: string) =>
    logs.filter(({ entry }) => (entry as { msg?: string } | undefined)?.msg === msg);
  const gaveUp = () => logged("Gave up on a newsletter row");

  /** An account changes its address, as the email-code route does, and its carry runs. */
  async function changeAccount(id: string, from: string, to: string, { carry = true } = {}) {
    await testApp.database.update(users).set({ email: to }).where(eq(users.id, id));
    if (carry) {
      await testApp.module
        .get(CarryEmailChangeUseCase)
        .execute({ userId: id, previousEmail: from, newEmail: to });
    }
  }

  async function change(to: string, options: { carry?: boolean } = {}) {
    const from = address;
    address = to;
    await changeAccount(userId, from, to, options);
  }

  const deleteAccount = (id = userId) => testApp.module.get(DeleteUserUseCase).execute(id);

  /** The account's move from A was refused, so its contact is still at A and a row says so. */
  async function refusedMove() {
    stub.members.set(hash(A), "subscribed");
    stub.fail("RENAME", StatusCodes.BAD_REQUEST);
    await change(B);
    await worker.drain();
    stub.requests.length = 0;
  }

  // `then` starts a supertest request; the helpers return a started one.
  const unsubscribe = (as = userId) =>
    testApp
      .delete(testApp.resolveOrpcPath(contract.newsletter.unsubscribe))
      .withAuth(as)
      .then((response) => response);

  const subscribe = (as = userId) =>
    testApp
      .post(testApp.resolveOrpcPath(contract.newsletter.subscribeDirect))
      .withAuth(as)
      .then((response) => response);

  // Each from its own client, so the form's limit per client never answers instead.
  const signUp = (email: string) => {
    client += 1;
    return testApp
      .post(testApp.resolveOrpcPath(contract.newsletter.subscribe))
      .withoutAuth()
      .set("X-Forwarded-For", `198.51.100.${client % 250}`)
      .send({ email })
      .then((response) => response);
  };

  const errorCode = (response: { body: unknown }) =>
    (response.body as { data?: { code?: string } }).data?.code;

  describe("an email change", () => {
    it("nudges the queue for the move the change wrote", async () => {
      const nudge = vi.spyOn(worker, "nudge");

      await change(B);

      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "move", address: A, toAddress: B, userId }),
      ]);
      expect(nudge).toHaveBeenCalled();
    });

    it("finishes a move whose contact left the old address before the rename reached it", async () => {
      stub.members.set(hash(A), "subscribed");
      const rename = stub.hold("RENAME");
      await change(B);
      const draining = worker.drain();
      await rename.arrived;
      stub.members.delete(hash(A));

      rename.release();
      await draining;

      expect(await rows()).toEqual([]);
      expect(gaveUp()).toEqual([]);
    });

    it("erases the contact of an account deleted after the change, before its carry", async () => {
      stub.members.set(hash(A), "subscribed");

      await change(B, { carry: false });
      const deleted = await deleteAccount();
      await testApp.module
        .get(CarryEmailChangeUseCase)
        .execute({ userId, previousEmail: A, newEmail: B });
      await worker.drain();

      expect(deleted.isSuccess()).toBe(true);
      expect(stub.of("RENAME")).toEqual([`RENAME ${hash(A)}`]);
      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`]);
      expect([...stub.members]).toEqual([]);
      expect(await rows()).toEqual([]);
    });
  });

  describe("a second change while the first move's rename is held", () => {
    let rename: ReturnType<MailchimpStub["hold"]>;
    let draining: Promise<unknown>;

    beforeEach(async () => {
      stub.members.set(hash(A), "subscribed");
      rename = stub.hold("RENAME");
      await change(B);
      draining = worker.drain();
      await rename.arrived;
      await change(C);
    });

    it("unsubscribes every address behind both moves", async () => {
      const off = unsubscribe();
      await vi.waitFor(async () => expect(await rows()).toHaveLength(5));
      rename.release();
      const response = await off;
      await draining;

      expect(response.status).toBe(StatusCodes.OK);
      expect([...stub.members]).toEqual([[hash(C), "unsubscribed"]]);
      expect(await rows()).toEqual([]);
    });

    it("erases every address behind both moves, which carry the contact on first", async () => {
      const deleted = await deleteAccount();
      rename.release();
      await draining;
      await worker.drain();

      expect(deleted.isSuccess()).toBe(true);
      expect(stub.of("RENAME")).toEqual([`RENAME ${hash(A)}`, `RENAME ${hash(B)}`]);
      expect(stub.of("DELETE")[0]).toBe(`DELETE ${hash(C)}`);
      expect([...stub.members]).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it("carries the subscription to the latest address", async () => {
      rename.release();
      await draining;

      expect(stub.of("RENAME")).toEqual([`RENAME ${hash(A)}`, `RENAME ${hash(B)}`]);
      expect([...stub.members]).toEqual([[hash(C), "subscribed"]]);
      expect(await rows()).toEqual([]);
    });
  });

  it("ends at the first address after a change and a change back", async () => {
    stub.members.set(hash(A), "subscribed");
    const rename = stub.hold("RENAME");
    await change(B);
    const draining = worker.drain();
    await rename.arrived;

    await change(A);
    rename.release();
    await draining;

    expect(stub.of("RENAME")).toEqual([`RENAME ${hash(A)}`, `RENAME ${hash(B)}`]);
    expect([...stub.members]).toEqual([[hash(A), "subscribed"]]);
    expect(await rows()).toEqual([]);
  });

  it("gives another account that subscribes at the old address its own contact, after the move", async () => {
    stub.members.set(hash(A), "subscribed");
    const rename = stub.hold("RENAME");
    await change(B);
    const draining = worker.drain();
    await rename.arrived;
    const other = await testApp.createTestUser({ email: A });

    let answered = false;
    const on = subscribe(other).then((response) => {
      answered = true;
      return response;
    });
    await vi.waitFor(async () =>
      expect((await rows()).map((row) => row.kind)).toEqual(["move", "subscribe"]),
    );
    expect(answered).toBe(false);
    rename.release();
    const response = await on;
    await draining;

    expect(response.body).toEqual({ status: "subscribed" });
    expect(stub.requests.indexOf(`RENAME ${hash(A)}`)).toBeLessThan(
      stub.requests.indexOf(`SUBSCRIBE ${hash(A)} subscribed`),
    );
    expect(new Map(stub.members)).toEqual(
      new Map([
        [hash(B), "subscribed"],
        [hash(A), "subscribed"],
      ]),
    );
  });

  describe("whose contact an old address holds", () => {
    it("erases a closed account's contact where its move takes it, and leaves the address's new holder alone", async () => {
      stub.members.set(hash(A), "subscribed");
      await change(B, { carry: false });
      await testApp.createTestUser({ email: A });

      await deleteAccount();
      await worker.drain();

      expect(stub.requests.filter((line) => !line.startsWith("GET"))).toEqual([
        `RENAME ${hash(A)}`,
        `DELETE ${hash(B)}`,
      ]);
      expect([...stub.members]).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it("keeps the subscription of a newcomer who subscribed while the leaver's move was held", async () => {
      stub.members.set(hash(A), "subscribed");
      const rename = stub.hold("RENAME");
      await change(B);
      const draining = worker.drain();
      await rename.arrived;
      const newcomer = await testApp.createTestUser({ email: A });
      const on = subscribe(newcomer);
      await vi.waitFor(async () =>
        expect((await rows()).map((row) => row.kind)).toEqual(["move", "subscribe"]),
      );

      await deleteAccount();
      rename.release();
      const response = await on;
      await draining;
      await worker.drain();

      expect(response.body).toEqual({ status: "subscribed" });
      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`]);
      expect([...stub.members]).toEqual([[hash(A), "subscribed"]]);
      expect(await rows()).toEqual([]);
    });

    it("hands the old address to a newcomer whose subscribe waited behind the leaver's refused move", async () => {
      stub.members.set(hash(A), "subscribed");
      const rename = stub.hold("RENAME");
      stub.fail("RENAME", StatusCodes.BAD_REQUEST);
      await change(B);
      const draining = worker.drain();
      await rename.arrived;
      const newcomer = await testApp.createTestUser({ email: A });
      const on = subscribe(newcomer);
      await vi.waitFor(async () =>
        expect((await rows()).map((row) => row.kind)).toEqual(["move", "subscribe"]),
      );

      rename.release();
      expect((await on).body).toEqual({ status: "subscribed" });
      await draining;
      stub.requests.length = 0;
      await unsubscribe();

      expect(stub.requests).toEqual([`UNSUBSCRIBE ${hash(B)}`]);
      expect(stub.members.get(hash(A))).toBe("subscribed");
      expect(await rows()).toEqual([]);
    });

    it("unsubscribes the leaver's contact at an old address another account only holds", async () => {
      await refusedMove();
      await testApp.createTestUser({ email: A });

      const response = await unsubscribe();

      expect(response.status).toBe(StatusCodes.OK);
      expect(stub.requests).toEqual([`UNSUBSCRIBE ${hash(B)}`, `UNSUBSCRIBE ${hash(A)}`]);
      expect([...stub.members]).toEqual([[hash(A), "unsubscribed"]]);
      expect(await rows()).toEqual([owedAt(A)]);
    });

    it("erases the leaver's contact at an old address another account only holds", async () => {
      await refusedMove();
      await testApp.createTestUser({ email: A });

      await deleteAccount();
      await worker.drain();

      expect(stub.requests).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect([...stub.members]).toEqual([]);
    });

    it.each([
      ["an unsubscribe", () => unsubscribe(), `UNSUBSCRIBE ${hash(B)}`],
      ["a deletion", () => deleteAccount().then(() => worker.drain()), `DELETE ${hash(B)}`],
    ] as const)(
      "leaves the subscription of a newcomer who subscribed at the old address to %s",
      async (_action, action, call) => {
        await refusedMove();
        const newcomer = await testApp.createTestUser({ email: A });
        expect((await subscribe(newcomer)).body).toEqual({ status: "subscribed" });
        stub.requests.length = 0;

        await action();

        expect(stub.requests).toEqual([call]);
        expect(stub.members.get(hash(A))).toBe("subscribed");
      },
    );

    it("runs a newcomer's subscribe written after the leaver's cleanup after it", async () => {
      await refusedMove();
      const written = await operations.writeChoice(userId, "unsubscribe");
      expect(written.isSuccess()).toBe(true);
      const newcomer = await testApp.createTestUser({ email: A });

      const response = await subscribe(newcomer);

      expect(response.body).toEqual({ status: "pending" });
      expect(stub.requests.indexOf(`UNSUBSCRIBE ${hash(A)}`)).toBeLessThan(
        stub.requests.indexOf(`SUBSCRIBE ${hash(A)} subscribed`),
      );
      expect(stub.members.get(hash(A))).toBe("pending");
    });

    it.each([
      [
        "an unsubscribe",
        () => unsubscribe(),
        [`UNSUBSCRIBE ${hash(B)}`, `UNSUBSCRIBE ${hash(A)}`],
        [[hash(A), "unsubscribed"]],
        () => [owedAt(A)],
      ],
      [
        "a deletion",
        () => deleteAccount().then(() => worker.drain()),
        [`DELETE ${hash(B)}`, `DELETE ${hash(A)}`],
        [],
        () => [],
      ],
    ] as const)(
      "still reaches the leaver's old address with %s after a sign-up for it from the public form",
      async (_action, action, calls, members, leftRows) => {
        await refusedMove();
        expect((await signUp("Amara@KNUST.edu.gh")).body).toEqual({ success: true });
        stub.requests.length = 0;

        await action();

        expect(stub.requests).toEqual(calls);
        expect([...stub.members]).toEqual(members);
        expect(await rows()).toEqual(leftRows());
      },
    );

    it("still cleans up the old address while a sign-up for it from the public form is under way", async () => {
      await refusedMove();
      const classify = stub.hold("CLASSIFY");
      const form = signUp(A);
      await classify.arrived;

      const off = unsubscribe();
      await vi.waitFor(async () =>
        expect((await rows()).map(({ kind, address }) => [kind, address])).toContainEqual([
          "unsubscribe",
          A,
        ]),
      );
      classify.release();
      expect((await off).status).toBe(StatusCodes.OK);
      await form;

      expect(stub.members.get(hash(A))).toBe("unsubscribed");
      expect(await rows()).toEqual([owedAt(A)]);
    });

    it("still erases the old address when the leaver is deleted while a sign-up for it is under way", async () => {
      await refusedMove();
      const classify = stub.hold("CLASSIFY");
      const form = signUp(A);
      await classify.arrived;

      await deleteAccount();
      classify.release();
      await form;
      await worker.drain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect(stub.members.has(hash(A))).toBe(false);
      expect(await rows()).toEqual([]);
    });

    it("keeps the leaver's claim when its move is refused with a sign-up from the public form behind it", async () => {
      stub.members.set(hash(A), "subscribed");
      const rename = stub.hold("RENAME");
      stub.fail("RENAME", StatusCodes.BAD_REQUEST);
      await change(B);
      const draining = worker.drain();
      await rename.arrived;
      const form = signUp(A);
      await vi.waitFor(async () =>
        expect((await rows()).map(({ kind }) => kind)).toEqual(["move", "subscribe_pending"]),
      );

      rename.release();
      await draining;
      expect((await form).body).toEqual({ success: true });
      stub.requests.length = 0;
      await unsubscribe();

      expect(stub.requests).toEqual([`UNSUBSCRIBE ${hash(B)}`, `UNSUBSCRIBE ${hash(A)}`]);
      expect(stub.members.get(hash(A))).toBe("unsubscribed");
    });

    it.each([
      [
        "refused",
        async (newcomer: string) => {
          stub.fail("SUBSCRIBE", StatusCodes.BAD_REQUEST);
          expect((await subscribe(newcomer)).status).toBe(StatusCodes.BAD_REQUEST);
        },
      ],
      [
        "withdrawn",
        async (newcomer: string) => {
          const written = await operations.writeChoice(newcomer, "subscribe");
          if (!written.isSuccess() || written.value === null) throw new Error("not written");
          expect((await operations.giveUp([written.value.choiceId])).isSuccess()).toBe(true);
        },
      ],
    ] as const)(
      "leaves the old address to the leaver when a newcomer's subscribe is %s",
      async (_case, attempt) => {
        await refusedMove();
        const newcomer = await testApp.createTestUser({ email: A });
        await attempt(newcomer);
        stub.requests.length = 0;

        await unsubscribe();

        expect(stub.requests).toEqual([`UNSUBSCRIBE ${hash(B)}`, `UNSUBSCRIBE ${hash(A)}`]);
        expect(stub.members.get(hash(A))).toBe("unsubscribed");
      },
    );

    it("leaves the old address to the leaver's deletion when a newcomer's subscribe was refused", async () => {
      await refusedMove();
      const newcomer = await testApp.createTestUser({ email: A });
      stub.fail("SUBSCRIBE", StatusCodes.BAD_REQUEST);
      expect((await subscribe(newcomer)).status).toBe(StatusCodes.BAD_REQUEST);
      stub.requests.length = 0;

      await deleteAccount();
      await worker.drain();

      expect(stub.requests).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect(stub.members.has(hash(A))).toBe(false);
    });

    it("gives the leaver no moment, once a newcomer's subscribe succeeds, to clean up the address", async () => {
      await refusedMove();
      const newcomer = await testApp.createTestUser({ email: A });
      const markDone = operations.markDone.bind(
        operations,
      ) as NewsletterOperationRepository["markDone"];
      const choices: Awaited<ReturnType<NewsletterOperationRepository["writeChoice"]>>[] = [];
      vi.spyOn(operations, "markDone").mockImplementationOnce(async (...args) => {
        const marked = await markDone(...args);
        choices.push(await operations.writeChoice(userId, "unsubscribe"));
        return marked;
      });

      expect((await subscribe(newcomer)).body).toEqual({ status: "subscribed" });

      expect(choices.map((choice) => choice.isSuccess() && choice.value?.cleanupIds)).toEqual([[]]);
    });

    it("ends the leaver's refused cleanup as failed, until the newcomer's subscribe ends it", async () => {
      await refusedMove();
      const written = await operations.writeChoice(userId, "unsubscribe");
      expect(written.isSuccess()).toBe(true);
      const newcomer = await testApp.createTestUser({ email: A });
      stub.fail("UNSUBSCRIBE", StatusCodes.BAD_REQUEST);

      const response = await subscribe(newcomer);

      expect(response.body).toEqual({ status: "subscribed" });
      expect(logged("Skipped a newsletter row")).toEqual([]);
      expect(gaveUp().map(({ entry }) => (entry as { kind: string }).kind)).toEqual([
        "move",
        "unsubscribe",
      ]);
      expect((await rows()).map(({ kind, address }) => [kind, address])).toEqual([
        ["unsubscribe", B],
      ]);
    });

    it.each([
      ["refused", "an unsubscribe"],
      ["refused", "a deletion"],
      ["withdrawn at the limit", "an unsubscribe"],
      ["withdrawn at the limit", "a deletion"],
    ] as const)(
      "keeps the leaver's refused move when the newcomer's subscribe behind it is %s, for %s",
      async (outcome, action) => {
        stub.members.set(hash(A), "subscribed");
        const rename = stub.hold("RENAME");
        stub.fail("RENAME", StatusCodes.BAD_REQUEST);
        await change(B);
        const draining = worker.drain();
        await rename.arrived;
        const newcomer = await testApp.createTestUser({ email: A });
        if (outcome === "refused") {
          stub.fail("SUBSCRIBE", StatusCodes.BAD_REQUEST);
        } else {
          requests.timings = { ...requests.timings, requestWaitMs: 300 };
        }

        const on = subscribe(newcomer);
        if (outcome === "refused") {
          await vi.waitFor(async () =>
            expect((await rows()).map(({ kind }) => kind)).toEqual(["move", "subscribe"]),
          );
        } else {
          expect((await on).status).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
        }
        rename.release();
        await draining;
        expect((await on).status).not.toBe(StatusCodes.OK);
        expect(gaveUp().map(({ entry }) => (entry as { kind: string }).kind)).toContain("move");
        stub.requests.length = 0;

        if (action === "an unsubscribe") {
          await unsubscribe();
          expect(stub.of("UNSUBSCRIBE")).toEqual([
            `UNSUBSCRIBE ${hash(B)}`,
            `UNSUBSCRIBE ${hash(A)}`,
          ]);
          expect(stub.members.get(hash(A))).toBe("unsubscribed");
        } else {
          await deleteAccount();
          await worker.drain();
          expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
          expect(stub.members.has(hash(A))).toBe(false);
        }
      },
    );

    /** The leaver acts while a newcomer's subscribe to the old address is written but not run. */
    describe("while a newcomer's subscribe waits", () => {
      const leaverActs = {
        "an unsubscribe": async () => {
          expect((await operations.writeChoice(userId, "unsubscribe")).isSuccess()).toBe(true);
        },
        "a deletion": async () => {
          expect((await deleteAccount()).isSuccess()).toBe(true);
        },
      } as const;

      async function newcomerWaits() {
        await refusedMove();
        const newcomer = await testApp.createTestUser({ email: A });
        const written = await operations.writeChoice(newcomer, "subscribe");
        if (!written.isSuccess() || written.value === null) throw new Error("not written");
        return written.value.choiceId;
      }

      it.each(["an unsubscribe", "a deletion"] as const)(
        "lets the newcomer's subscribe, once it succeeds, cancel what the leaver wrote with %s",
        async (action) => {
          await newcomerWaits();
          await leaverActs[action]();

          await worker.drain();

          expect(stub.of("SUBSCRIBE")).toEqual([`SUBSCRIBE ${hash(A)} subscribed`]);
          expect(
            stub.requests.filter((line) => line.includes(hash(A)) && !line.startsWith("GET")),
          ).toEqual([`SUBSCRIBE ${hash(A)} subscribed`]);
          expect(stub.members.get(hash(A))).toBe("subscribed");
          expect((await rows()).map(({ kind, status }) => [kind, status])).toEqual([
            ["subscribe", "done"],
          ]);
        },
      );

      it.each([
        ["refused", "an unsubscribe"],
        ["refused", "a deletion"],
        ["withdrawn", "an unsubscribe"],
        ["withdrawn", "a deletion"],
      ] as const)(
        "runs the leaver's cleanup of the address when the newcomer's subscribe is %s, for %s",
        async (outcome, action) => {
          const choiceId = await newcomerWaits();
          await leaverActs[action]();
          if (outcome === "refused") {
            stub.fail("SUBSCRIBE", StatusCodes.BAD_REQUEST);
          } else {
            expect((await operations.giveUp([choiceId])).isSuccess()).toBe(true);
          }

          await worker.drain();

          if (action === "an unsubscribe") {
            expect(stub.of("UNSUBSCRIBE")).toContain(`UNSUBSCRIBE ${hash(A)}`);
            expect(stub.members.get(hash(A))).toBe("unsubscribed");
          } else {
            expect(stub.of("DELETE")).toContain(`DELETE ${hash(A)}`);
            expect(stub.members.has(hash(A))).toBe(false);
          }
        },
      );

      it("answers the leaver's off when the newcomer's subscribe it ran cancelled its cleanup", async () => {
        await newcomerWaits();

        const response = await unsubscribe();

        expect(response.status).toBe(StatusCodes.OK);
        expect(stub.of("UNSUBSCRIBE")).toEqual([`UNSUBSCRIBE ${hash(B)}`]);
        expect(stub.members.get(hash(A))).toBe("subscribed");
      });
    });

    it("refuses a newcomer's subscribe written after the leaver's deletion erased the address", async () => {
      await refusedMove();
      await deleteAccount();
      const newcomer = await testApp.createTestUser({ email: A });
      await worker.drain();

      const response = await subscribe(newcomer);

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect(errorCode(response)).toBe("MAILCHIMP_FORGOTTEN_EMAIL");
    });

    it("does not end another account's given-up erasure when it subscribes at that address", async () => {
      stub.members.set(hash(A), "subscribed");
      stub.fail("DELETE", StatusCodes.BAD_REQUEST);
      await deleteAccount();
      await worker.drain();
      const newcomer = await testApp.createTestUser({ email: A });

      expect((await subscribe(newcomer)).body).toEqual({ status: "subscribed" });

      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "erase", status: "failed", address: A, userId }),
      ]);
    });

    it("ends its own earlier given-up rows on the address once its subscribe succeeds", async () => {
      stub.fail("SUBSCRIBE", StatusCodes.BAD_REQUEST);
      expect((await subscribe()).status).toBe(StatusCodes.BAD_REQUEST);
      expect((await rows()).map(({ status }) => status)).toEqual(["failed"]);

      expect((await subscribe()).body).toEqual({ status: "subscribed" });

      expect(await rows()).toEqual([]);
    });

    it("does not let a newcomer's move carry off a contact the leaver's row still claims", async () => {
      await refusedMove();
      const newcomer = await testApp.createTestUser({ email: A });
      await changeAccount(newcomer, A, C);
      await worker.drain();

      expect(stub.of("RENAME")).toEqual([]);
      expect(stub.members.get(hash(A))).toBe("subscribed");

      await unsubscribe();

      expect(new Map(stub.members)).toEqual(new Map([[hash(A), "unsubscribed"]]));
    });
  });

  describe("a move Mailchimp refused", () => {
    beforeEach(async () => {
      await refusedMove();
    });

    it("stays as a given-up row with both addresses, logged once", async () => {
      expect(await rows()).toEqual([
        expect.objectContaining({
          kind: "move",
          status: "failed",
          address: A,
          toAddress: B,
          attempts: 1,
          lastError: "MAILCHIMP_SUBSCRIBE_FAILED",
        }),
      ]);
      expect(gaveUp()).toEqual([
        {
          level: "error",
          entry: expect.objectContaining({ kind: "move", userId, attempts: 1 }) as unknown,
        },
      ]);
    });

    it("leaves its old address to the next unsubscribe", async () => {
      const response = await unsubscribe();

      expect(response.status).toBe(StatusCodes.OK);
      expect(stub.requests).toEqual([`UNSUBSCRIBE ${hash(B)}`, `UNSUBSCRIBE ${hash(A)}`]);
      expect([...stub.members]).toEqual([[hash(A), "unsubscribed"]]);
      expect(await rows()).toEqual([owedAt(A)]);
    });

    it("leaves its old address to the deletion", async () => {
      await deleteAccount();
      await worker.drain();

      expect(stub.requests).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect([...stub.members]).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it("is replaced by the deletion's erasures, which alone remain when Mailchimp refuses them", async () => {
      stub.fail("DELETE", StatusCodes.BAD_REQUEST, 2);

      await deleteAccount();
      await worker.drain();

      expect((await rows()).map(({ kind, status, address }) => [kind, status, address])).toEqual([
        ["erase", "failed", B],
        ["erase", "failed", A],
      ]);
    });

    it("answers what Mailchimp accepted for the current address, and retries the old one after", async () => {
      stub.fail("UNSUBSCRIBE", StatusCodes.SERVICE_UNAVAILABLE);
      const nudge = vi.spyOn(worker, "nudge");

      const response = await subscribe();

      expect(response.body).toEqual({ status: "subscribed" });
      expect(
        (await rows()).filter((row) => row.kind === "unsubscribe").map((row) => row.address),
      ).toEqual([A]);
      expect(nudge).toHaveBeenCalled();

      await worker.drain();

      expect(stub.of("UNSUBSCRIBE")).toEqual([`UNSUBSCRIBE ${hash(A)}`, `UNSUBSCRIBE ${hash(A)}`]);
      expect(new Map(stub.members)).toEqual(
        new Map([
          [hash(A), "unsubscribed"],
          [hash(B), "subscribed"],
        ]),
      );
      expect(await rows()).toEqual([owedAt(A)]);
    });

    it("keeps its record when the unsubscribe that would cover it gives up waiting", async () => {
      requests.timings = { ...requests.timings, requestWaitMs: 300 };
      const held = stub.hold("UNSUBSCRIBE");

      const response = await unsubscribe();
      await held.arrived;

      expect(response.status).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect((await rows()).map(({ kind, status }) => [kind, status])).toEqual([
        ["move", "failed"],
        ["unsubscribe", "pending"],
      ]);
      held.release();
      await vi.waitFor(async () =>
        expect((await rows()).map(({ kind }) => kind)).toEqual(["move"]),
      );

      const again = await unsubscribe();

      expect(again.status).toBe(StatusCodes.OK);
      expect(stub.members.get(hash(A))).toBe("unsubscribed");
      expect(await rows()).toEqual([owedAt(A)]);
    });

    it("is resolved as soon as an action covering its address succeeds", async () => {
      expect((await unsubscribe()).status).toBe(StatusCodes.OK);

      expect(await rows()).toEqual([owedAt(A)]);
    });
  });

  it("resolves a move refused while the cleanup covering it waited behind it", async () => {
    stub.members.set(hash(A), "subscribed");
    const rename = stub.hold("RENAME");
    stub.fail("RENAME", StatusCodes.BAD_REQUEST);
    await change(B);
    const draining = worker.drain();
    await rename.arrived;
    const off = unsubscribe();
    await vi.waitFor(async () => expect(await rows()).toHaveLength(3));

    rename.release();
    expect((await off).status).toBe(StatusCodes.OK);
    await draining;

    expect(stub.members.get(hash(A))).toBe("unsubscribed");
    expect(await rows()).toEqual([owedAt(A)]);
  });

  describe("a closed account's other rows", () => {
    it.each([
      ["a subscribe", "subscribe"],
      ["an unsubscribe", "unsubscribe"],
    ] as const)(
      "end %s without a call, as its erasure covers the address, and log it once",
      async (_case, kind) => {
        stub.members.set(hash(A), "subscribed");
        const written = await operations.writeChoice(userId, kind);
        expect(written.isSuccess()).toBe(true);

        await deleteAccount();
        await worker.drain();

        expect(stub.requests).toEqual([`DELETE ${hash(A)}`]);
        expect(await rows()).toEqual([]);
        expect(logged("Skipped a newsletter row")).toEqual([
          {
            level: "warn",
            entry: expect.objectContaining({ kind, userId, reason: "ACCOUNT_CLOSED" }) as unknown,
          },
        ]);
      },
    );

    it("are deleted rather than kept when they fail, as its erasures stand for its addresses", async () => {
      stub.members.set(hash(A), "subscribed");
      await change(B, { carry: false });
      await deleteAccount();
      stub.fail("RENAME", StatusCodes.BAD_REQUEST);
      stub.fail("DELETE", StatusCodes.BAD_REQUEST, 2);

      await worker.drain();

      expect(stub.requests.filter((line) => !line.startsWith("GET"))).toEqual([
        `RENAME ${hash(A)}`,
        `DELETE ${hash(B)}`,
        `DELETE ${hash(A)}`,
      ]);
      expect((await rows()).map(({ kind, status, address }) => [kind, status, address])).toEqual([
        ["erase", "failed", B],
        ["erase", "failed", A],
      ]);
    });

    it("are deleted rather than kept when their last try could not look the account up", async () => {
      stub.members.set(hash(A), "subscribed");
      await change(B, { carry: false });
      await deleteAccount();
      stub.fail("DELETE", StatusCodes.BAD_REQUEST, 2);
      const findAddressOf = operations.findAddressOf.bind(
        operations,
      ) as NewsletterOperationRepository["findAddressOf"];
      let lookups = 0;
      vi.spyOn(operations, "findAddressOf").mockImplementation((id) => {
        lookups += 1;
        return lookups <= 5
          ? Promise.resolve(failure(AppError.internal("Lookup failed")))
          : findAddressOf(id);
      });

      await worker.drain();

      expect(stub.of("RENAME")).toEqual([]);
      expect((await rows()).map(({ kind, status, address }) => [kind, status, address])).toEqual([
        ["erase", "failed", B],
        ["erase", "failed", A],
      ]);
    });
  });

  describe("a failure", () => {
    beforeEach(() => {
      stub.members.set(hash(A), "subscribed");
    });

    it.each([
      StatusCodes.TOO_MANY_REQUESTS,
      StatusCodes.INTERNAL_SERVER_ERROR,
      StatusCodes.SERVICE_UNAVAILABLE,
    ])("answered %s is tried again, and the row finishes when it passes", async (status) => {
      stub.fail("RENAME", status, 2);

      await change(B);
      await worker.drain();

      expect(stub.of("RENAME")).toHaveLength(3);
      expect([...stub.members]).toEqual([[hash(B), "subscribed"]]);
      expect(await rows()).toEqual([]);
      expect(gaveUp()).toEqual([]);
    });

    it("that keeps happening is given up after the fifth try, and logged once", async () => {
      stub.fail("RENAME", StatusCodes.SERVICE_UNAVAILABLE, 10);

      await change(B);
      await worker.drain();

      expect(stub.of("RENAME")).toHaveLength(5);
      expect(await rows()).toEqual([
        expect.objectContaining({
          status: "failed",
          attempts: 5,
          lastError: "MAILCHIMP_SUBSCRIBE_FAILED",
        }),
      ]);
      expect(gaveUp()).toHaveLength(1);
    });

    it("refusing our key waits without spending a try", async () => {
      stub.fail("RENAME", StatusCodes.UNAUTHORIZED);

      await change(B);
      await worker.drain();

      const [row] = await rows();
      expect(row).toMatchObject({ status: "pending", attempts: 0, claimedAt: null });
      expect(row.nextAttemptAt.getTime() - row.updatedAt.getTime()).toBeGreaterThanOrEqual(59_000);
      expect(gaveUp()).toEqual([]);
    });

    it("getting no answer spends a try and waits the next step of the ladder", async () => {
      worker.timings = { ...worker.timings, retryWaitsMs: [120_000, 120_000, 120_000, 120_000] };
      stub.fail("RENAME", "unreachable");

      await change(B);
      await worker.drain();

      const [row] = await rows();
      expect(row).toMatchObject({ status: "pending", attempts: 1, claimedAt: null });
      expect(row.nextAttemptAt.getTime() - row.updatedAt.getTime()).toBeGreaterThanOrEqual(119_000);
    });

    it("getting no answer, try after try, is given up after the fifth", async () => {
      stub.fail("RENAME", "unreachable", 10);

      await change(B);
      await worker.drain();
      await worker.drain();

      expect(stub.of("RENAME")).toHaveLength(5);
      expect(await rows()).toEqual([expect.objectContaining({ status: "failed", attempts: 5 })]);
      expect(gaveUp()).toHaveLength(1);
    });

    it("of a forgotten address reaches the switch with its own code", async () => {
      stub.forgotten.add(hash(A));

      const response = await subscribe();

      expect(response.status).toBe(StatusCodes.BAD_REQUEST);
      expect(errorCode(response)).toBe("MAILCHIMP_FORGOTTEN_EMAIL");
      expect(await rows()).toEqual([
        expect.objectContaining({
          kind: "subscribe",
          status: "failed",
          lastError: "MAILCHIMP_FORGOTTEN_EMAIL",
        }),
      ]);
    });

    it("refused reaches the switch as the route answered before the queue", async () => {
      stub.fail("SUBSCRIBE", StatusCodes.BAD_REQUEST);

      const response = await subscribe();

      expect(response.status).toBe(StatusCodes.BAD_REQUEST);
      expect(response.body).toMatchObject({
        message: "Mailchimp: Request failed with status code 400",
        data: { code: "MAILCHIMP_SUBSCRIBE_FAILED" },
      });
    });
  });

  describe("the drain on the timer", () => {
    it.each([
      ["refused our key", StatusCodes.UNAUTHORIZED, { retried: 0, deferred: 3 }],
      ["unanswered", "unreachable", { retried: 3, deferred: 0 }],
    ] as const)(
      "stops after three %s calls in a row, and picks up again next time",
      async (_case, answer, counts) => {
        worker.timings = { ...worker.timings, retryWaitsMs: [60_000, 60_000, 60_000, 60_000] };
        for (const each of ["petra@uu.nl", "lukas@wur.nl", "joost@uu.nl", "nadia@wur.nl"]) {
          const written = await operations.writeSignUp(each);
          expect(written.isSuccess()).toBe(true);
        }
        stub.fail("GET", answer, 3);

        expect(await worker.drain()).toEqual({
          done: 0,
          ...counts,
          skipped: 0,
          failed: 0,
          dropped: 0,
        });
        const untouched = (await rows()).filter((row) => row.lastError === null);
        expect(untouched).toHaveLength(1);
        expect(untouched[0]).toMatchObject({ attempts: 0, claimedAt: null });

        expect(await worker.drain()).toMatchObject({ done: 1, retried: 0, deferred: 0 });
        expect(await rows()).toHaveLength(3);
      },
    );
  });

  describe("a request's wait", () => {
    it("runs the row ahead of its own before that row's next scheduled try", async () => {
      worker.timings = { ...worker.timings, retryWaitsMs: [60_000, 60_000, 60_000, 60_000] };
      stub.members.set(hash(A), "subscribed");
      stub.fail("RENAME", StatusCodes.SERVICE_UNAVAILABLE);
      await change(B);
      await worker.drain();

      const response = await unsubscribe();

      expect(response.status).toBe(StatusCodes.OK);
      expect(stub.of("RENAME")).toHaveLength(2);
      expect([...stub.members]).toEqual([[hash(B), "unsubscribed"]]);
    });

    it.each([
      ["fails again", StatusCodes.SERVICE_UNAVAILABLE],
      ["gets our key refused", StatusCodes.UNAUTHORIZED],
    ] as const)(
      "answers at once when the row ahead %s, which keeps its tries and its schedule",
      async (_case, status) => {
        worker.timings = { ...worker.timings, retryWaitsMs: [60_000, 60_000, 60_000, 60_000] };
        stub.members.set(hash(A), "subscribed");
        stub.fail("RENAME", StatusCodes.SERVICE_UNAVAILABLE);
        stub.fail("RENAME", status);
        await change(B);
        await worker.drain();
        const [before] = await rows();
        const started = Date.now();

        const response = await unsubscribe();

        expect(response.status).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
        expect(errorCode(response)).toBe("MAILCHIMP_UNSUBSCRIBE_FAILED");
        expect(Date.now() - started).toBeLessThan(requests.timings.requestWaitMs);
        const [after] = await rows();
        expect(after).toMatchObject({ kind: "move", status: "pending", attempts: 1 });
        expect(after.nextAttemptAt).toEqual(before.nextAttemptAt);
      },
    );

    it("does not spend another account's tries, however many requests run its row early", async () => {
      worker.timings = { ...worker.timings, retryWaitsMs: [60_000, 60_000, 60_000, 60_000] };
      stub.members.set(hash(A), "subscribed");
      stub.fail("RENAME", StatusCodes.SERVICE_UNAVAILABLE, 10);
      await change(B);
      await worker.drain();

      for (let index = 0; index < 4; index += 1) {
        expect((await signUp(A)).body).toEqual({ success: true });
      }

      expect(stub.of("RENAME").length).toBeGreaterThanOrEqual(5);
      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "move", status: "pending", attempts: 1 }),
        ...Array.from({ length: 4 }, (): unknown =>
          expect.objectContaining({ kind: "subscribe_pending", status: "pending" }),
        ),
      ]);
      expect(gaveUp()).toEqual([]);
    });

    it("still ends a row it ran early when Mailchimp refuses it", async () => {
      worker.timings = { ...worker.timings, retryWaitsMs: [60_000, 60_000, 60_000, 60_000] };
      stub.members.set(hash(A), "subscribed");
      stub.fail("RENAME", StatusCodes.SERVICE_UNAVAILABLE);
      await change(B);
      await worker.drain();
      stub.fail("RENAME", StatusCodes.BAD_REQUEST);

      await unsubscribe();

      expect((await rows()).find((row) => row.kind === "move")).toBeUndefined();
      expect(gaveUp()).toHaveLength(1);
    });

    it("answers from its row when the drain ran it while the request looked for work", async () => {
      const claimAmong = operations.claimAmong.bind(
        operations,
      ) as NewsletterOperationRepository["claimAmong"];
      vi.spyOn(operations, "claimAmong").mockImplementationOnce(async (...args) => {
        await worker.drain();
        return claimAmong(...args);
      });

      const response = await subscribe();

      expect(response.body).toEqual({ status: "subscribed" });
      expect(stub.of("SUBSCRIBE")).toEqual([`SUBSCRIBE ${hash(A)} subscribed`]);
    });

    it("stops at its first outage answer, as the person waiting would be told the same", async () => {
      await refusedMove();
      stub.fail("UNSUBSCRIBE", StatusCodes.UNAUTHORIZED, 5);

      const response = await unsubscribe();

      expect(response.status).not.toBe(StatusCodes.OK);
      expect(stub.of("UNSUBSCRIBE")).toHaveLength(1);
    });

    it("answers the existing error when its row cannot run in time, and leaves none of its rows", async () => {
      requests.timings = { ...requests.timings, requestWaitMs: 300 };
      stub.members.set(hash(A), "subscribed");
      const rename = stub.hold("RENAME");
      await change(B);
      const draining = worker.drain();
      await rename.arrived;

      const response = await unsubscribe();

      expect(response.status).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(errorCode(response)).toBe("MAILCHIMP_UNSUBSCRIBE_FAILED");
      expect((await rows()).map(({ kind }) => kind)).toEqual(["move"]);
      rename.release();
      await draining;
      expect([...stub.members]).toEqual([[hash(B), "subscribed"]]);
    });

    it("lets a call already under way finish after answering, and sweeps what it left", async () => {
      requests.timings = { ...requests.timings, requestWaitMs: 300 };
      const put = stub.hold("SUBSCRIBE");

      const response = await subscribe();
      await put.arrived;

      expect(response.status).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(errorCode(response)).toBe("MAILCHIMP_SUBSCRIBE_FAILED");
      put.release();
      await vi.waitFor(async () =>
        expect(await rows()).toEqual([
          expect.objectContaining({ kind: "subscribe", status: "done", result: "subscribed" }),
        ]),
      );
      expect(stub.members.get(hash(A))).toBe("subscribed");

      worker.timings = { ...worker.timings, doneKeptMs: 0 };
      await worker.drain();
      expect(await rows()).toEqual([]);
    });

    it("does not retry a row whose request answered the person, once its call fails", async () => {
      requests.timings = { ...requests.timings, requestWaitMs: 300 };
      const put = stub.hold("SUBSCRIBE");
      stub.fail("SUBSCRIBE", StatusCodes.SERVICE_UNAVAILABLE);

      const response = await subscribe();
      await put.arrived;
      expect(response.status).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "subscribe", status: "pending", abandoned: true }),
      ]);

      put.release();
      await vi.waitFor(async () => expect(await rows()).toEqual([]));
      await worker.drain();

      expect(stub.of("SUBSCRIBE")).toHaveLength(1);
      expect(stub.members.has(hash(A))).toBe(false);
    });

    it("lets another server drop, without a call, a given-up row whose runner never came back", async () => {
      requests.timings = { ...requests.timings, requestWaitMs: 300 };
      stub.hold("SUBSCRIBE");

      await subscribe();
      const other = new NewsletterQueueWorker(operations, testApp.module.get(MailchimpAdapter));
      other.timings = { ...worker.timings, leaseMs: 50 };
      await pause(100);

      expect(await other.drain()).toMatchObject({ dropped: 1 });
      expect(await rows()).toEqual([]);
      expect(stub.of("SUBSCRIBE")).toHaveLength(1);
    });
  });

  describe("an environment without a newsletter", () => {
    beforeEach(() => {
      vi.spyOn(config, "isConfigured", "get").mockReturnValue(false);
    });

    it("keeps what an account owes an old address when its move runs here, and ends the move", async () => {
      vi.spyOn(config, "isConfigured", "get").mockReturnValue(true);
      stub.members.set(hash(A), "unsubscribed");
      await change(B);
      await worker.drain();
      await change(A);
      await worker.drain();
      vi.spyOn(config, "isConfigured", "get").mockReturnValue(false);

      await change(C);
      await worker.drain();

      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "move", status: "owed", address: A, userId }),
      ]);
      expect(gaveUp()).toEqual([]);
      expect(logs.filter(({ level }) => level === "error")).toEqual([]);
    });

    it("leaves nothing behind when an account is deleted, and logs no failure", async () => {
      await deleteAccount();
      await worker.drain();

      expect(await rows()).toEqual([]);
      expect(gaveUp()).toEqual([]);
      expect(logged("Skipped a newsletter row")).toEqual([
        {
          level: "warn",
          entry: expect.objectContaining({
            kind: "erase",
            userId,
            reason: "MAILCHIMP_NOT_CONFIGURED",
          }) as unknown,
        },
      ]);
      expect(stub.requests).toEqual([]);
    });

    it("answers the switch as before, and writes nothing", async () => {
      const response = await subscribe();

      expect(response.status).toBe(StatusCodes.INTERNAL_SERVER_ERROR);
      expect(errorCode(response)).toBe("MAILCHIMP_NOT_CONFIGURED");
      expect(await rows()).toEqual([]);
    });
  });

  describe("the public sign-up form", () => {
    it("queues a sign-up behind a move out of its address", async () => {
      stub.members.set(hash(A), "subscribed");
      const rename = stub.hold("RENAME");
      await change(B);
      const draining = worker.drain();
      await rename.arrived;

      const form = signUp(A);
      await vi.waitFor(async () =>
        expect((await rows()).map(({ kind }) => kind)).toEqual(["move", "subscribe_pending"]),
      );
      rename.release();
      const response = await form;
      await draining;

      expect(response.body).toEqual({ success: true });
      expect(stub.requests.indexOf(`RENAME ${hash(A)}`)).toBeLessThan(
        stub.requests.indexOf(`SUBSCRIBE ${hash(A)} pending`),
      );
      expect(new Map(stub.members)).toEqual(
        new Map([
          [hash(B), "subscribed"],
          [hash(A), "pending"],
        ]),
      );
    });

    it("only classifies an address that is already subscribed", async () => {
      stub.members.set(hash(A), "subscribed");

      expect((await signUp(A)).body).toEqual({ success: true });

      expect(stub.requests).toEqual([`GET ${hash(A)}`, `CLASSIFY ${hash(A)}`]);
      expect(stub.members.get(hash(A))).toBe("subscribed");
    });

    it("deletes a refused sign-up, which no account could resolve, and logs it once", async () => {
      stub.fail("SUBSCRIBE", StatusCodes.BAD_REQUEST);

      const response = await signUp("petra@uu.nl");

      expect(response.body).toEqual({ success: true });
      expect(await rows()).toEqual([]);
      expect(gaveUp()).toHaveLength(1);
      expect(gaveUp()[0].entry).not.toHaveProperty("userId");
    });
  });

  describe("a deleted account's earlier addresses", () => {
    /** Deletes the account and runs the queue until nothing is left to run. */
    async function deleteAndDrain() {
      await deleteAccount();
      await worker.drain();
    }

    it("erases an address whose unsubscribed contact a change of address left behind", async () => {
      expect((await subscribe()).body).toEqual({ status: "subscribed" });
      expect((await unsubscribe()).status).toBe(StatusCodes.OK);
      await change(B);
      await worker.drain();
      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "move", status: "owed", address: A, userId }),
      ]);

      await deleteAndDrain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect([...stub.members]).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it("erases an address left pending, so nobody can confirm it after the account is gone", async () => {
      stub.members.set(hash(A), "pending");
      await change(B);
      await worker.drain();

      await deleteAndDrain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect(stub.members.has(hash(A))).toBe(false);
    });

    it("erases an old address the move only unsubscribed, as the new one was already a member", async () => {
      stub.members.set(hash(A), "subscribed");
      stub.members.set(hash(B), "subscribed");
      await change(B);
      await worker.drain();
      expect(stub.members.get(hash(A))).toBe("unsubscribed");

      await deleteAndDrain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect([...stub.members]).toEqual([]);
    });

    it("erases an old address a cleanup unsubscribed after the move was refused", async () => {
      await refusedMove();
      expect((await subscribe()).body).toEqual({ status: "subscribed" });
      await worker.drain();
      expect(await rows()).toEqual([owedAt(A)]);

      await deleteAndDrain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect([...stub.members]).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it("keeps nothing when the move carried the contact or found none", async () => {
      stub.members.set(hash(A), "subscribed");
      await change(B);
      await change(C);
      await worker.drain();

      expect(await rows()).toEqual([]);
      expect([...stub.members]).toEqual([[hash(C), "subscribed"]]);
    });

    it("keeps nothing for an account deleted while its move ran", async () => {
      stub.members.set(hash(A), "unsubscribed");
      await change(B);
      const lookup = stub.hold("GET");
      const draining = worker.drain();
      await lookup.arrived;

      await deleteAccount();
      lookup.release();
      await draining;
      await worker.drain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect(await rows()).toEqual([]);
    });

    /**
     * The account leaves a pending contact at A for B, which it owes; comes back to A and
     * subscribes; then leaves A for C, and the rename carries the contact to C.
     */
    async function leaveAgainCleanly() {
      stub.members.set(hash(A), "pending");
      await change(B);
      await worker.drain();
      await change(A);
      await worker.drain();
      expect((await subscribe()).body).toEqual({ status: "subscribed" });
      await change(C);
      await worker.drain();
      expect([...stub.members]).toEqual([[hash(C), "subscribed"]]);
    }

    it("drops what it owed an address once a later move leaves nothing there", async () => {
      await leaveAgainCleanly();

      expect(await rows()).toEqual([]);
    });

    it.each([
      [
        "another account's move lands",
        async (): Promise<string> => {
          const other = await testApp.createTestUser({ email: "ana@uu.nl" });
          stub.members.set(hash("ana@uu.nl"), "subscribed");
          await changeAccount(other, "ana@uu.nl", A);
          await worker.drain();
          return "subscribed";
        },
      ],
      [
        "somebody signs up on the public form",
        async (): Promise<string> => {
          expect((await signUp(A)).body).toEqual({ success: true });
          return "pending";
        },
      ],
    ] as const)(
      "leaves the contact of whoever is at the address after %s there, when it is deleted",
      async (_case, arrive) => {
        await leaveAgainCleanly();
        const status = await arrive();
        expect(stub.members.get(hash(A))).toBe(status);
        stub.requests.length = 0;

        await deleteAndDrain();

        expect(stub.of("DELETE")).toEqual([`DELETE ${hash(C)}`]);
        expect(stub.members.has(hash(C))).toBe(false);
        expect(stub.members.get(hash(A))).toBe(status);
      },
    );

    it("keeps what it owes an address when a later move leaves a contact there again", async () => {
      stub.members.set(hash(A), "unsubscribed");
      await change(B);
      await worker.drain();
      await change(A);
      await worker.drain();
      await change(C);
      await worker.drain();
      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "move", status: "owed", address: A, userId }),
      ]);

      await deleteAndDrain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(C)}`, `DELETE ${hash(A)}`]);
      expect(stub.members.has(hash(A))).toBe(false);
    });

    it.each([
      [
        "owes",
        async () => {
          stub.members.set(hash(A), "unsubscribed");
          await change(B);
          await worker.drain();
        },
      ],
      ["gave up moving from", () => refusedMove()],
    ] as const)(
      "ends the claim of an account that %s an address another account's rename lands on",
      async (_case, leave) => {
        await leave();
        stub.members.delete(hash(A));
        const other = await testApp.createTestUser({ email: "ana@uu.nl" });
        stub.members.set(hash("ana@uu.nl"), "subscribed");
        await changeAccount(other, "ana@uu.nl", A);
        await worker.drain();
        expect(stub.members.get(hash(A))).toBe("subscribed");
        stub.requests.length = 0;

        await deleteAndDrain();

        expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`]);
        expect(stub.members.get(hash(A))).toBe("subscribed");
      },
    );

    it.each([
      [
        "somebody signs up on the public form",
        async (): Promise<string> => {
          requests.timings = { ...requests.timings, requestWaitMs: 300 };
          expect((await signUp(A)).body).toEqual({ success: true });
          return "pending";
        },
      ],
      [
        "another account's move lands",
        async (): Promise<string> => {
          const other = await testApp.createTestUser({ email: "ana@uu.nl" });
          stub.members.set(hash("ana@uu.nl"), "subscribed");
          await changeAccount(other, "ana@uu.nl", A);
          return "subscribed";
        },
      ],
    ] as const)(
      "leaves the address its rename left to whoever %s while it ran, when it is deleted then",
      async (_case, arrive) => {
        stub.members.set(hash(A), "subscribed");
        const rename = stub.hold("RENAME");
        await change(C);
        const draining = worker.drain();
        await rename.arrived;
        const status = await arrive();

        await deleteAccount();
        rename.release();
        await draining;
        await worker.drain();

        expect(stub.of("DELETE")).toEqual([`DELETE ${hash(C)}`]);
        expect(stub.members.has(hash(C))).toBe(false);
        expect(stub.members.get(hash(A))).toBe(status);
      },
    );

    it("still erases the old address when its move, cut short by the deletion, left a contact there", async () => {
      stub.members.set(hash(A), "subscribed");
      stub.members.set(hash(C), "subscribed");
      await change(C, { carry: false });

      await deleteAndDrain();

      expect(stub.of("UNSUBSCRIBE")).toEqual([`UNSUBSCRIBE ${hash(A)}`]);
      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(C)}`, `DELETE ${hash(A)}`]);
      expect([...stub.members]).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it("erases the address it moved back to, when deleted before the queue ran", async () => {
      stub.members.set(hash(A), "subscribed");
      await change(B);
      await change(A);

      await deleteAndDrain();

      expect(stub.requests.filter((line) => !line.startsWith("GET"))).toEqual([
        `RENAME ${hash(A)}`,
        `RENAME ${hash(B)}`,
        `DELETE ${hash(A)}`,
      ]);
      expect([...stub.members]).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it("erases the address it came back to by way of another, when deleted before the queue ran", async () => {
      stub.members.set(hash(A), "subscribed");
      await change(B);
      await change(C);
      await change(A);

      await deleteAndDrain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(A)}`]);
      expect([...stub.members]).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it.each([
      ["is refused", () => stub.fail("RENAME", StatusCodes.BAD_REQUEST)],
      [
        "finds another member at the old address",
        () => {
          stub.members.set(hash(A), "subscribed");
        },
      ],
    ] as const)(
      "erases the contact where it stayed, when the move back %s",
      async (outcome, interfere) => {
        stub.members.set(hash(A), "subscribed");
        await change(B);
        await change(A);
        await deleteAccount();
        const first = stub.hold(outcome === "is refused" ? "RENAME" : "GET");
        const firstGetB = outcome === "is refused" ? null : stub.hold("GET");
        const second = stub.hold(outcome === "is refused" ? "RENAME" : "GET");
        const draining = worker.drain();
        await first.arrived;
        first.release();
        if (firstGetB !== null) {
          await firstGetB.arrived;
          firstGetB.release();
        }
        await second.arrived;
        interfere();
        second.release();
        await draining;
        await worker.drain();

        expect(stub.of("DELETE")).toContain(`DELETE ${hash(B)}`);
        expect(stub.members.has(hash(B))).toBe(false);
        expect(await rows()).toEqual([]);
      },
    );

    it("keeps one owed row per address however often the account leaves it", async () => {
      stub.members.set(hash(A), "unsubscribed");
      await change(B);
      await change(A);
      await change(B);
      await worker.drain();

      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "move", status: "owed", address: A, userId }),
      ]);
    });

    it("erases an owed address the account holds again once", async () => {
      stub.members.set(hash(A), "unsubscribed");
      await change(B);
      await worker.drain();
      await change(A);
      await worker.drain();

      await deleteAndDrain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(A)}`]);
      expect(await rows()).toEqual([]);
    });

    it("does not unsubscribe an owed address when the account switches off", async () => {
      await refusedMove();
      expect((await subscribe()).body).toEqual({ status: "subscribed" });
      await worker.drain();
      stub.requests.length = 0;

      expect((await unsubscribe()).status).toBe(StatusCodes.OK);

      expect(stub.of("UNSUBSCRIBE")).toEqual([`UNSUBSCRIBE ${hash(B)}`]);
      expect(await rows()).toEqual([owedAt(A)]);
    });

    it("hands an owed address to a newcomer whose subscribe there succeeds", async () => {
      await refusedMove();
      expect((await subscribe()).body).toEqual({ status: "subscribed" });
      await worker.drain();
      const newcomer = await testApp.createTestUser({ email: A });
      expect((await subscribe(newcomer)).body).toEqual({ status: "pending" });
      stub.requests.length = 0;

      await deleteAndDrain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`]);
      expect(stub.members.get(hash(A))).toBe("pending");
    });

    it("still erases an owed address after a sign-up for it from the public form", async () => {
      await refusedMove();
      expect((await subscribe()).body).toEqual({ status: "subscribed" });
      await worker.drain();
      expect((await signUp(A)).body).toEqual({ success: true });
      stub.requests.length = 0;

      await deleteAndDrain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`, `DELETE ${hash(A)}`]);
      expect(stub.members.has(hash(A))).toBe(false);
    });

    it("does not let a newcomer's move or deletion take on the contact the leaver owes", async () => {
      await refusedMove();
      expect((await subscribe()).body).toEqual({ status: "subscribed" });
      await worker.drain();
      const newcomer = await testApp.createTestUser({ email: A });
      await changeAccount(newcomer, A, C);
      await worker.drain();
      await deleteAccount(newcomer);
      await worker.drain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(C)}`]);
      expect(stub.members.get(hash(A))).toBe("unsubscribed");
      expect(await rows()).toEqual([owedAt(A)]);
    });
  });

  describe("a subscribe whose classification fails after its contact was written", () => {
    beforeEach(() => {
      vi.spyOn(config, "communityKind", "get").mockReturnValue("tag");
    });

    it("still hands the address over, so the former holder's deletion leaves the newcomer's contact", async () => {
      await refusedMove();
      const newcomer = await testApp.createTestUser({ email: A });
      stub.fail("TAGS", StatusCodes.SERVICE_UNAVAILABLE);

      const response = await subscribe(newcomer);
      expect(response.status).not.toBe(StatusCodes.OK);
      expect(stub.members.get(hash(A))).toBe("subscribed");
      stub.requests.length = 0;

      await deleteAccount();
      await worker.drain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(B)}`]);
      expect(stub.members.get(hash(A))).toBe("subscribed");
    });
  });

  describe("an erasure that keeps failing", () => {
    const erasureOwed = () => logged("A deleted account's newsletter erasure is still owed");

    beforeEach(() => {
      stub.members.set(hash(A), "subscribed");
    });

    it("is tried past the fifth failure until Mailchimp confirms it, and signalled once", async () => {
      stub.fail("DELETE", StatusCodes.SERVICE_UNAVAILABLE, 7);

      await deleteAccount();
      await worker.drain();

      expect(stub.of("DELETE")).toHaveLength(8);
      expect(stub.members.has(hash(A))).toBe(false);
      expect(await rows()).toEqual([]);
      expect(gaveUp()).toEqual([]);
      expect(erasureOwed()).toEqual([
        {
          level: "error",
          entry: expect.objectContaining({
            errorCode: "MAILCHIMP_DELETE_FAILED",
            userId,
            attempts: 5,
            gdprErasureComplete: false,
            requiresManualIntervention: true,
          }) as unknown,
        },
      ]);
    });

    it("keeps waiting at the last step of the ladder after the fifth failure", async () => {
      worker.timings = { ...worker.timings, retryWaitsMs: [0, 0, 0, 90_000] };
      stub.fail("DELETE", StatusCodes.SERVICE_UNAVAILABLE, 10);

      await deleteAccount();
      await worker.drain();

      const [row] = await rows();
      expect(row).toMatchObject({ kind: "erase", status: "pending", attempts: 4 });
      expect(stub.of("DELETE")).toHaveLength(4);
      await testApp.database
        .update(newsletterOperations)
        .set({ nextAttemptAt: new Date(0) })
        .where(eq(newsletterOperations.id, row.id));
      await worker.drain();

      const [after] = await rows();
      expect(after).toMatchObject({ kind: "erase", status: "pending", attempts: 5 });
      expect(after.nextAttemptAt.getTime() - after.updatedAt.getTime()).toBeGreaterThanOrEqual(
        89_000,
      );
    });

    it("is tried again when no answer comes, however often", async () => {
      stub.fail("DELETE", "unreachable", 6);

      await deleteAccount();
      for (let drain = 0; drain < 5 && (await rows()).length > 0; drain += 1) {
        await worker.drain();
      }

      expect(stub.of("DELETE")).toHaveLength(7);
      expect(await rows()).toEqual([]);
      expect(gaveUp()).toEqual([]);
    });

    it("is tried again when attempts run past their deadline", async () => {
      worker.timings = { ...worker.timings, attemptDeadlineMs: 100 };
      for (let held = 0; held < 5; held += 1) stub.hold("DELETE");

      await deleteAccount();
      await worker.drain();

      expect(stub.of("DELETE")).toHaveLength(6);
      expect(stub.members.has(hash(A))).toBe(false);
      expect(await rows()).toEqual([]);
      expect(gaveUp()).toEqual([]);
      expect(erasureOwed()).toHaveLength(1);
    });

    it("that Mailchimp refuses ends given up, and is signalled", async () => {
      stub.fail("DELETE", StatusCodes.BAD_REQUEST);

      await deleteAccount();
      await worker.drain();

      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "erase", status: "failed", address: A }),
      ]);
      expect(erasureOwed()).toEqual([
        {
          level: "error",
          entry: expect.objectContaining({
            errorCode: "MAILCHIMP_DELETE_FAILED",
            userId,
            gdprErasureComplete: false,
            requiresManualIntervention: true,
          }) as unknown,
        },
      ]);
    });
  });

  it("runs a public sign-up whose request stopped waiting for it", async () => {
    requests.timings = { ...requests.timings, requestWaitMs: 300 };
    stub.members.set(hash(A), "subscribed");
    const rename = stub.hold("RENAME");
    await change(B);
    const draining = worker.drain();
    await rename.arrived;

    expect((await signUp(A)).body).toEqual({ success: true });
    expect(await rows()).toEqual([
      expect.objectContaining({ kind: "move" }),
      expect.objectContaining({ kind: "subscribe_pending", status: "pending" }),
    ]);

    rename.release();
    await draining;
    await worker.drain();

    expect(stub.of("SUBSCRIBE")).toEqual([`SUBSCRIBE ${hash(A)} pending`]);
    expect(stub.members.get(hash(A))).toBe("pending");
    expect(await rows()).toEqual([]);
  });

  describe("an erasure", () => {
    beforeEach(() => {
      stub.members.set(hash(A), "subscribed");
    });

    it("nudges the queue for the erasure the deletion wrote", async () => {
      const nudge = vi.spyOn(worker, "nudge");

      await deleteAccount();

      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "erase", address: A, userId }),
      ]);
      expect(nudge).toHaveBeenCalled();
    });

    it("is tried again until Mailchimp confirms it", async () => {
      stub.fail("DELETE", StatusCodes.SERVICE_UNAVAILABLE);

      await deleteAccount();
      await worker.drain();

      expect(stub.of("DELETE")).toEqual([`DELETE ${hash(A)}`, `DELETE ${hash(A)}`]);
      expect([...stub.members]).toEqual([]);
      expect(await rows()).toEqual([]);
    });

    it("that Mailchimp refuses stays as a given-up row with its address", async () => {
      stub.fail("DELETE", StatusCodes.BAD_REQUEST);

      await deleteAccount();
      await worker.drain();

      expect(await rows()).toEqual([
        expect.objectContaining({
          kind: "erase",
          status: "failed",
          address: A,
          userId,
          lastError: "MAILCHIMP_DELETE_FAILED",
        }),
      ]);
      expect(gaveUp()).toHaveLength(1);
    });
  });

  describe("a second server", () => {
    it("runs a row again when its lease runs out mid-call; the late outcome lands on nothing", async () => {
      stub.members.set(hash(A), "subscribed");
      const rename = stub.hold("RENAME");
      await change(B);
      const stalled = worker.drain();
      await rename.arrived;
      const other = new NewsletterQueueWorker(operations, testApp.module.get(MailchimpAdapter));
      other.timings = { ...worker.timings, leaseMs: 50 };
      await pause(100);

      await other.drain();

      expect([...stub.members]).toEqual([[hash(B), "subscribed"]]);
      expect(await rows()).toEqual([]);
      rename.release();
      await stalled;
      expect(stub.of("RENAME")).toEqual([`RENAME ${hash(A)}`, `RENAME ${hash(A)}`]);
      expect([...stub.members]).toEqual([[hash(B), "subscribed"]]);
      expect(
        logged("Lost the claim on a newsletter row before recording its outcome"),
      ).toHaveLength(1);
      expect(gaveUp()).toEqual([]);
    });

    it("does not let a late outcome end a row the server that took it over is retrying", async () => {
      worker.timings = { ...worker.timings, retryWaitsMs: [60_000, 60_000, 60_000, 60_000] };
      stub.members.set(hash(A), "subscribed");
      const rename = stub.hold("RENAME");
      await change(B);
      const stalled = worker.drain();
      await rename.arrived;
      const other = new NewsletterQueueWorker(operations, testApp.module.get(MailchimpAdapter));
      other.timings = { ...worker.timings, leaseMs: 50 };
      await pause(100);
      stub.fail("RENAME", StatusCodes.SERVICE_UNAVAILABLE);
      await other.drain();

      rename.release();
      await stalled;

      expect(await rows()).toEqual([
        expect.objectContaining({ kind: "move", status: "pending", attempts: 2, claimedAt: null }),
      ]);
      expect(
        logged("Lost the claim on a newsletter row before recording its outcome"),
      ).toHaveLength(1);
    });

    it("that stops lets its call record its outcome, and claims nothing after", async () => {
      stub.members.set(hash(A), "subscribed");
      const stopping = new NewsletterQueueWorker(operations, testApp.module.get(MailchimpAdapter));
      stopping.timings = worker.timings;
      const rename = stub.hold("RENAME");
      await change(B);
      const draining = stopping.drain();
      await rename.arrived;

      let stopped = false;
      const shutdown = stopping.onApplicationShutdown().then(() => {
        stopped = true;
      });
      await pause(50);
      expect(stopped).toBe(false);
      rename.release();
      await shutdown;
      await draining;

      expect(await rows()).toEqual([]);
      await change(C);
      await stopping.drain();
      expect((await rows()).map(({ kind, status }) => [kind, status])).toEqual([
        ["move", "pending"],
      ]);
    });

    it.each(["scheduled drain", "disconnected request"])(
      "records a claim pending in a %s before Nest finishes shutting down",
      async (owner) => {
        stub.members.set(hash(A), "subscribed");
        await change(B);
        const stoppingWorker = new NewsletterQueueWorker(
          operations,
          testApp.module.get(MailchimpAdapter),
        );
        stoppingWorker.timings = worker.timings;
        const [{ id }] = await rows();
        const lease = stoppingWorker.timings.leaseMs;
        const claim =
          owner === "scheduled drain"
            ? await operations.claimDue(lease)
            : await operations.claimAmong([id], [], lease);
        let releaseClaim!: () => void;
        const held = new Promise<void>((resolve) => {
          releaseClaim = resolve;
        });
        const waitForClaim = async () => {
          await held;
          return claim;
        };
        const claimOperation =
          owner === "scheduled drain"
            ? vi.spyOn(operations, "claimDue").mockImplementationOnce(waitForClaim)
            : vi.spyOn(operations, "claimAmong").mockImplementationOnce(waitForClaim);
        const context = await Test.createTestingModule({
          providers: [{ provide: NewsletterQueueWorker, useValue: stoppingWorker }],
        }).compile();
        await context.init();

        const request = new NewsletterRequestService(operations, stoppingWorker);
        const handling =
          owner === "scheduled drain"
            ? stoppingWorker.drainOnSchedule()
            : request.runUntilSettled([id], [id]);
        await vi.waitFor(() => expect(claimOperation).toHaveBeenCalledTimes(1));
        let stopped = false;
        const shutdown = context.close("SIGTERM").then(() => {
          stopped = true;
        });
        try {
          await vi.waitFor(() => expect(stoppingWorker.isStopping).toBe(true));
          expect(stopped).toBe(false);
          releaseClaim();
          await shutdown;

          expect(await rows()).toEqual([]);
          expect(stub.members.get(hash(B))).toBe("subscribed");
          expect(claimOperation).toHaveBeenCalledTimes(1);
        } finally {
          releaseClaim();
          await Promise.allSettled([shutdown, handling]);
        }
      },
    );
  });
});
