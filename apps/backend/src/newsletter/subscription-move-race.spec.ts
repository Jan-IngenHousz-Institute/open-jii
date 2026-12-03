import { Logger } from "@nestjs/common";
import { createHash } from "crypto";
import { createServer } from "http";
import type { IncomingMessage, Server, ServerResponse } from "http";
import { StatusCodes } from "http-status-codes";
import { inspect } from "node:util";

import { contract } from "@repo/api/contract";
import { eq, notifications, sql, users } from "@repo/database";

import { MailchimpConfigService } from "../common/modules/mailchimp/config/config.service";
import { NotificationOutboxWorker } from "../notifications/application/services/notification-outbox.worker";
import { TestHarness } from "../test/test-harness";
import { CarryEmailChangeUseCase } from "../users/application/use-cases/carry-email-change/carry-email-change";
import { DeleteUserUseCase } from "../users/application/use-cases/delete-user/delete-user";

const PREVIOUS = "amara@knust.edu.gh";
const CURRENT = "amara@wur.nl";
const AUDIENCE = "audience";

const hash = (email: string) => createHash("md5").update(email.trim().toLowerCase()).digest("hex");

/**
 * Mailchimp's members by address hash. A rename asked for while `holdRename` is set waits, and
 * lands right after the next delete or unsubscribe has been applied: between the two calls a
 * deletion or an unsubscribe makes, where their order decides the outcome. With
 * `releaseAfterSubscribe` it lands right after a subscribe as well, and with `releaseByHand` it
 * waits for `releaseRename` instead. Like Mailchimp, it refuses to subscribe an unsubscribed
 * member directly, and a rename onto an address that already has a member.
 */
class MailchimpStub {
  readonly members = new Map<string, string>();
  readonly requests: string[] = [];
  holdRename = false;
  releaseByHand = false;
  releaseAfterSubscribe = false;
  renameStatus: number | null = null;
  private heldRename: (() => void) | null = null;
  private renamed!: () => void;
  readonly renameDone = new Promise<void>((resolve) => {
    this.renamed = resolve;
  });
  private arrived!: () => void;
  readonly renameArrived = new Promise<void>((resolve) => {
    this.arrived = resolve;
  });
  private server: Server | null = null;

  async start(): Promise<string> {
    this.server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => this.answer(request, Buffer.concat(chunks).toString(), response));
    });
    await new Promise<void>((resolve) => this.server?.listen(0, "127.0.0.1", resolve));
    const address = this.server.address();
    if (address === null || typeof address === "string") throw new Error("No port");
    return `http://127.0.0.1:${address.port}/3.0`;
  }

  async stop(): Promise<void> {
    this.heldRename?.();
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  private answer(request: IncomingMessage, raw: string, response: ServerResponse) {
    // /3.0/lists/<audience>/members/<hash>[/actions/<action>]
    const [, , , , , member, , action] = (request.url ?? "").split("/");
    const send = (status: number, body?: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const body = raw ? (JSON.parse(raw) as Record<string, string>) : {};

    if (request.method === "GET") {
      this.requests.push(`GET ${member}`);
      const status = this.members.get(member);
      return status ? send(200, { status }) : send(404, { status: 404 });
    }

    if (request.method === "PATCH" && body.email_address) {
      this.requests.push(`RENAME ${member}`);
      const rename = () => {
        const status = this.members.get(member);
        const taken = this.members.has(hash(body.email_address));
        this.renameStatus = status === undefined ? 404 : taken ? 400 : 200;
        if (status === undefined) {
          send(404, { status: 404 });
        } else if (taken) {
          send(400, { title: "Member Exists" });
        } else {
          this.members.delete(member);
          this.members.set(hash(body.email_address), status);
          send(200, {});
        }
        this.heldRename = null;
        this.renamed();
      };
      if (!this.holdRename) return rename();
      this.heldRename = rename;
      this.arrived();
      return;
    }

    if (request.method === "PUT") {
      this.requests.push(`SUBSCRIBE ${member} ${body.status}`);
      if (this.members.get(member) === "unsubscribed" && body.status === "subscribed") {
        return send(400, { title: "Member In Compliance State" });
      }
      this.members.set(member, body.status);
      if (this.releaseAfterSubscribe) this.heldRename?.();
      return send(200, {});
    }

    const exists = this.members.has(member);
    if (request.method === "POST" && action === "delete-permanent") {
      this.requests.push(`DELETE ${member}`);
      this.members.delete(member);
    } else if (request.method === "PATCH") {
      this.requests.push(`UNSUBSCRIBE ${member}`);
      if (exists) this.members.set(member, body.status);
    }
    if (!this.releaseByHand) this.heldRename?.();
    return exists ? send(200, {}) : send(404, { status: 404 });
  }

  releaseRename(): void {
    this.heldRename?.();
  }
}

describe("the newsletter move after an email change, against a deletion or an unsubscribe", () => {
  const testApp = TestHarness.App;
  let stub: MailchimpStub;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    stub = new MailchimpStub();
    const baseUrl = await stub.start();
    const config = testApp.module.get(MailchimpConfigService);
    vi.spyOn(config, "isConfigured", "get").mockReturnValue(true);
    vi.spyOn(config, "apiKey", "get").mockReturnValue("test-key");
    vi.spyOn(config, "audienceId", "get").mockReturnValue(AUDIENCE);
    vi.spyOn(config, "baseUrl", "get").mockReturnValue(baseUrl);
    vi.spyOn(testApp.module.get(NotificationOutboxWorker), "nudge").mockImplementation(
      () => undefined,
    );
    userId = await testApp.createTestUser({ email: PREVIOUS });
  });

  afterEach(async () => {
    await stub.stop();
    testApp.afterEach();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  /** The account changes to CURRENT and its carry starts the move, which runs on its own. */
  async function changeAddress() {
    stub.members.set(hash(PREVIOUS), "subscribed");
    await testApp.database.update(users).set({ email: CURRENT }).where(eq(users.id, userId));
    await testApp.module.get(CarryEmailChangeUseCase).execute({
      userId,
      previousEmail: PREVIOUS,
      newEmail: CURRENT,
    });
  }

  const deleteAccount = () => testApp.module.get(DeleteUserUseCase).execute(userId);

  const unsubscribe = () =>
    testApp
      .delete(testApp.resolveOrpcPath(contract.newsletter.unsubscribe))
      .withAuth(userId)
      .expect(StatusCodes.OK);

  describe("while the move's rename is held", () => {
    beforeEach(() => {
      stub.holdRename = true;
    });

    it("deletes the old member first, so the rename finds nothing and no member is left", async () => {
      await changeAddress();
      await stub.renameArrived;

      const deleted = await deleteAccount();
      await stub.renameDone;

      expect(deleted.isSuccess()).toBe(true);
      expect(stub.renameStatus).toBe(404);
      expect(stub.requests.filter((line) => line.startsWith("DELETE"))).toEqual([
        `DELETE ${hash(PREVIOUS)}`,
        `DELETE ${hash(CURRENT)}`,
      ]);
      expect([...stub.members]).toEqual([]);
    });

    it("unsubscribes the old member first, so the new address arrives unsubscribed", async () => {
      await changeAddress();
      await stub.renameArrived;

      await unsubscribe();
      await stub.renameDone;

      expect(stub.renameStatus).toBe(200);
      expect([...stub.members]).toEqual([[hash(CURRENT), "unsubscribed"]]);
    });
  });

  const subscribe = () =>
    testApp
      .post(testApp.resolveOrpcPath(contract.newsletter.subscribeDirect))
      .withAuth(userId)
      .expect(StatusCodes.OK);

  describe("subscribing while the move's rename is held", () => {
    beforeEach(() => {
      stub.holdRename = true;
    });

    it("leaves the old address unsubscribed and the new one subscribed, the rename refused", async () => {
      stub.releaseByHand = true;
      await changeAddress();
      await stub.renameArrived;

      const response = await subscribe();
      stub.releaseRename();
      await stub.renameDone;

      expect(response.body).toEqual({ status: "subscribed" });
      expect(stub.renameStatus).toBe(400);
      expect(new Map(stub.members)).toEqual(
        new Map([
          [hash(PREVIOUS), "unsubscribed"],
          [hash(CURRENT), "subscribed"],
        ]),
      );
    });

    it("ends subscribed when the rename lands between the two calls, refused as the new member is in place", async () => {
      stub.releaseAfterSubscribe = true;
      await changeAddress();
      await stub.renameArrived;

      const response = await subscribe();
      await stub.renameDone;

      expect(response.body).toEqual({ status: "subscribed" });
      expect(stub.renameStatus).toBe(400);
      expect(new Map(stub.members)).toEqual(
        new Map([
          [hash(PREVIOUS), "unsubscribed"],
          [hash(CURRENT), "subscribed"],
        ]),
      );
    });
  });

  describe("once the move has finished", () => {
    it("deletes the member at the new address, the old address answering a harmless 404", async () => {
      await changeAddress();
      await stub.renameDone;

      const deleted = await deleteAccount();

      expect(deleted.isSuccess()).toBe(true);
      expect(stub.requests.slice(-2)).toEqual([
        `DELETE ${hash(PREVIOUS)}`,
        `DELETE ${hash(CURRENT)}`,
      ]);
      expect([...stub.members]).toEqual([]);
    });

    it("keeps the moved member subscribed, then finds nothing left at the old address", async () => {
      await changeAddress();
      await stub.renameDone;
      stub.requests.length = 0;

      const response = await subscribe();

      expect(response.body).toEqual({ status: "subscribed" });
      expect(stub.requests).toEqual([
        `SUBSCRIBE ${hash(CURRENT)} subscribed`,
        `UNSUBSCRIBE ${hash(PREVIOUS)}`,
      ]);
      expect([...stub.members]).toEqual([[hash(CURRENT), "subscribed"]]);
    });

    it("unsubscribes the member at the new address", async () => {
      await changeAddress();
      await stub.renameDone;

      await unsubscribe();

      expect([...stub.members]).toEqual([[hash(CURRENT), "unsubscribed"]]);
    });
  });

  describe("asks nothing of the previous address", () => {
    it("without a recent change", async () => {
      stub.members.set(hash(PREVIOUS), "subscribed");

      await subscribe();
      await unsubscribe();
      await deleteAccount();

      // The account never changed, so its current address is PREVIOUS: one call each, as before.
      expect(stub.requests).toEqual([
        `SUBSCRIBE ${hash(PREVIOUS)} subscribed`,
        `UNSUBSCRIBE ${hash(PREVIOUS)}`,
        `DELETE ${hash(PREVIOUS)}`,
      ]);
    });

    it("for a change older than a move can take", async () => {
      await changeAddress();
      await stub.renameDone;
      await testApp.database
        .update(notifications)
        .set({ createdAt: sql`(now() AT TIME ZONE 'UTC') - make_interval(mins => 10)` })
        .where(eq(notifications.recipientId, userId));
      stub.requests.length = 0;

      await unsubscribe();
      await deleteAccount();

      expect(stub.requests).toEqual([`UNSUBSCRIBE ${hash(CURRENT)}`, `DELETE ${hash(CURRENT)}`]);
    });

    it("when another open account holds it now", async () => {
      await changeAddress();
      await stub.renameDone;
      await testApp.createTestUser({ email: PREVIOUS });
      stub.requests.length = 0;

      await subscribe();
      await unsubscribe();
      await deleteAccount();

      expect(stub.requests).toEqual([
        `SUBSCRIBE ${hash(CURRENT)} subscribed`,
        `UNSUBSCRIBE ${hash(CURRENT)}`,
        `DELETE ${hash(CURRENT)}`,
      ]);
    });
  });

  it("logs no address on the way, a failed rename included", async () => {
    const calls: unknown[] = [];
    for (const level of ["log", "warn", "error", "debug", "verbose"] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        calls.push(args);
      });
    }
    stub.holdRename = true;

    await changeAddress();
    await stub.renameArrived;
    await deleteAccount();
    await stub.renameDone;

    expect(calls.length).toBeGreaterThan(0);
    expect(inspect(calls, { depth: 10 })).not.toMatch(/amara@/);
  });
});
