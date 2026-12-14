import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";

import { openJiiEmailOTP } from "@repo/auth/email-otp";
import { authSchema, sharedAuthOptions } from "@repo/auth/options";
import { openJiiOrganization } from "@repo/auth/organization";
import {
  accounts,
  and,
  createSecondaryDatabase,
  db,
  eq,
  invitations,
  newsletterOperations,
  notifications,
  organizationInvitations,
  organizationMembers,
  profiles,
  resourceGrants,
  sessions,
  sql,
  users,
} from "@repo/database";

import { EmailAdapter } from "../common/modules/email/services/email.adapter";
import { MailchimpAdapter } from "../common/modules/mailchimp/mailchimp.adapter";
import { AppError, failure, success } from "../common/utils/fp-utils";
import { NewsletterQueueWorker } from "../newsletter/application/services/newsletter-queue.worker";
import { NotificationDispatchService } from "../notifications/application/services/notification-dispatch.service";
import { NotificationOutboxWorker } from "../notifications/application/services/notification-outbox.worker";
import { NotificationRepository } from "../notifications/core/repositories/notification.repository";
import { TestHarness } from "../test/test-harness";
import { CarryEmailChangeUseCase } from "./application/use-cases/carry-email-change/carry-email-change";
import { DeleteUserUseCase } from "./application/use-cases/delete-user/delete-user";
import { InvitationRepository } from "./core/repositories/user-invitation.repository";
import { UserRepository } from "./core/repositories/user.repository";
import { UserAuthHook } from "./presentation/hooks/user-auth.hook";

const CHANGE_PATH = "/email-otp/change-email";
const OLD_EMAIL = "amara@knust.edu.gh";
const NEW_EMAIL = "amara@wur.nl";
const ORCID_ID = "0000-0002-1825-0097";

const sendEmail = vi.fn((_message: { email: string; otp: string; type: string }) =>
  Promise.resolve(),
);

/** What the after hooks saw of the session on the change route, before and after. */
const seen: { session?: string; newSession?: string }[] = [];

/**
 * A real instance on the test database, as `registration-email-change.spec.ts` builds one,
 * with the hook attached to `hooks.after` the way the Nest adapter attaches it.
 */
function buildAuth(
  hook: UserAuthHook,
  database: typeof db = db,
  beforeUserUpdate?: () => Promise<void>,
) {
  return betterAuth({
    ...sharedAuthOptions,
    databaseHooks: beforeUserUpdate
      ? { user: { update: { before: async () => void (await beforeUserUpdate()) } } }
      : undefined,
    secret: "email-change-spec-secret-0123456789abcdef",
    baseURL: "http://localhost:3020",
    database: drizzleAdapter(database, { provider: "pg", schema: authSchema }),
    plugins: [
      openJiiEmailOTP({ playReview: { email: undefined, otp: undefined }, sendEmail }),
      openJiiOrganization(),
    ],
    hooks: {
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== CHANGE_PATH) return;
        seen.push({
          session: ctx.context.session?.user.email,
          newSession: ctx.context.newSession?.user.email,
        });
        await hook.handleEmailChange(ctx);
      }),
    },
  });
}

describe("changing the address of an account that has one", () => {
  const testApp = TestHarness.App;
  let auth: ReturnType<typeof buildAuth>;
  let carry: ReturnType<typeof vi.spyOn>;
  let moveSubscription: ReturnType<typeof vi.spyOn>;
  let sendNotice: ReturnType<typeof vi.spyOn>;

  async function signIn(email: string) {
    const signedIn = await anotherBrowser(email);
    // Registration leaves a profile; the outbox emails only an account with an active one.
    await db
      .insert(profiles)
      .values({ userId: signedIn.userId, firstName: "Amara", lastName: "Mensah" });
    return signedIn;
  }

  /** A sign-in with its own cookies, as a second browser holds them. */
  async function anotherBrowser(email: string) {
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
    if (!otp) throw new Error("No sign-in code was stored");

    const { headers: setCookies, response } = await auth.api.signInEmailOTP({
      body: { email, otp },
      returnHeaders: true,
    });
    const cookie = setCookies
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    sendEmail.mockClear();
    return { userId: response.user.id, headers: new Headers({ cookie }) };
  }

  async function changeTo(newEmail: string, headers: Headers) {
    const requested = await auth.api.requestEmailChangeEmailOTP({
      body: { newEmail },
      headers,
      asResponse: true,
    });
    expect(requested.status).toBe(200);
    const sent = sendEmail.mock.calls.at(-1)?.[0];
    expect(sent).toMatchObject({ email: newEmail, type: "change-email" });

    return auth.api.changeEmailEmailOTP({
      body: { newEmail, otp: sent?.otp ?? "" },
      headers,
      asResponse: true,
    });
  }

  const noticesFor = (userId: string) =>
    db
      .select()
      .from(notifications)
      .where(
        and(eq(notifications.recipientId, userId), eq(notifications.type, "email_address_changed")),
      );

  beforeAll(async () => {
    await testApp.setup();
    auth = buildAuth(testApp.module.get(UserAuthHook));
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    seen.length = 0;
    sendEmail.mockClear();
    carry = vi.spyOn(testApp.module.get(CarryEmailChangeUseCase), "execute");
    moveSubscription = vi
      .spyOn(testApp.module.get(MailchimpAdapter), "moveSubscription")
      .mockResolvedValue(success("nothing"));
    sendNotice = vi
      .spyOn(testApp.module.get(EmailAdapter), "sendEmailAddressChangedNotification")
      .mockResolvedValue(success(undefined));
    // The spec drains the outbox itself, so dispatch's own nudge stays out of the way.
    vi.spyOn(testApp.module.get(NotificationOutboxWorker), "nudge").mockImplementation(
      () => undefined,
    );
  });

  afterEach(() => {
    testApp.afterEach();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("hands the after hook the address before the change and the one after it", async () => {
    const { headers } = await signIn(OLD_EMAIL);

    const changed = await changeTo(NEW_EMAIL, headers);

    expect(changed.status).toBe(200);
    expect(seen).toEqual([{ session: OLD_EMAIL, newSession: NEW_EMAIL }]);
  });

  it("carries the invitation, the newsletter and the notice to where they belong", async () => {
    const { userId, headers } = await signIn(OLD_EMAIL);
    const inviterId = await testApp.createTestUser({ name: "Ivy Inviter" });
    const invitation = await testApp.addOrganizationInvitation({
      organizationId: await testApp.createOrganization("Photosynthesis Lab"),
      email: OLD_EMAIL,
      inviterId,
    });

    const changed = await changeTo(NEW_EMAIL, headers);

    expect(changed.status).toBe(200);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user).toMatchObject({ email: NEW_EMAIL, emailVerified: true });
    expect(carry).toHaveBeenCalledExactlyOnceWith({
      userId,
      previousEmail: OLD_EMAIL,
      newEmail: NEW_EMAIL,
    });

    const [moved] = await db
      .select()
      .from(organizationInvitations)
      .where(eq(organizationInvitations.id, invitation.id));
    expect(moved).toMatchObject({ email: NEW_EMAIL, invitedEmail: OLD_EMAIL, status: "pending" });
    await testApp.module.get(NewsletterQueueWorker).drain();
    expect(moveSubscription).toHaveBeenCalledExactlyOnceWith(OLD_EMAIL, NEW_EMAIL);

    expect(await noticesFor(userId)).toEqual([
      expect.objectContaining({
        actorId: null,
        params: { previousEmail: OLD_EMAIL, newEmail: NEW_EMAIL },
      }),
    ]);
    await testApp.module.get(NotificationOutboxWorker).drain();
    expect(sendNotice).toHaveBeenCalledExactlyOnceWith({ email: OLD_EMAIL });
  });

  async function inviteToExperiment() {
    const inviterId = await testApp.createTestUser({ name: "Ivy Inviter" });
    const { experiment } = await testApp.createExperiment({
      name: "Leaf Spectra",
      userId: inviterId,
    });
    const [invitation] = await db
      .insert(invitations)
      .values({
        resourceType: "experiment",
        resourceId: experiment.id,
        email: OLD_EMAIL,
        invitedBy: inviterId,
      })
      .returning();
    return { experimentId: experiment.id, invitationId: invitation.id };
  }

  const experimentInvitation = async (id: string) => {
    const [row] = await db
      .select({ email: invitations.email, status: invitations.status })
      .from(invitations)
      .where(eq(invitations.id, id));
    return row;
  };

  const grantsTo = (userId: string, experimentId: string) =>
    db
      .select({ role: resourceGrants.role })
      .from(resourceGrants)
      .where(
        and(
          eq(resourceGrants.granteeType, "user"),
          eq(resourceGrants.granteeId, userId),
          eq(resourceGrants.resourceId, experimentId),
        ),
      );

  it("moves an experiment invitation to the new address and accepts it in the same request", async () => {
    const { userId, headers } = await signIn(OLD_EMAIL);
    const { experimentId, invitationId } = await inviteToExperiment();

    const changed = await changeTo(NEW_EMAIL, headers);

    expect(changed.status).toBe(200);
    expect(await experimentInvitation(invitationId)).toEqual({
      email: NEW_EMAIL,
      status: "accepted",
    });
    expect(await grantsTo(userId, experimentId)).toEqual([{ role: "viewer" }]);
  });

  it("leaves an experiment invitation it could not accept pending at the new address", async () => {
    const { userId, headers } = await signIn(OLD_EMAIL);
    const { experimentId, invitationId } = await inviteToExperiment();
    vi.spyOn(testApp.module.get(InvitationRepository), "acceptInvitation").mockResolvedValue(
      failure(AppError.internal("database gone")),
    );

    const changed = await changeTo(NEW_EMAIL, headers);

    expect(changed.status).toBe(200);
    expect(await experimentInvitation(invitationId)).toEqual({
      email: NEW_EMAIL,
      status: "pending",
    });
    expect(await grantsTo(userId, experimentId)).toEqual([]);
  });

  it("carries nothing for a registration, whose email was an ORCID iD", async () => {
    const { userId, headers } = await signIn("signing-up@example.com");
    await db
      .update(users)
      .set({ email: ORCID_ID, emailVerified: false, registered: false })
      .where(eq(users.id, userId));
    await db.insert(accounts).values({ userId, providerId: "orcid", accountId: ORCID_ID });

    const changed = await changeTo(NEW_EMAIL, headers);

    expect(changed.status).toBe(200);
    expect(seen).toEqual([{ session: ORCID_ID, newSession: NEW_EMAIL }]);
    expect(carry).not.toHaveBeenCalled();
    await testApp.module.get(NewsletterQueueWorker).drain();
    expect(moveSubscription).not.toHaveBeenCalled();
    expect(await noticesFor(userId)).toEqual([]);
  });

  it("refuses a confirm the account's deletion overtook, and leaves nothing of the change behind", async () => {
    const { userId, headers } = await signIn(OLD_EMAIL);
    // The deletion commits after the route has found the account by its old address, and
    // before it writes the new one.
    const overtaken = buildAuth(testApp.module.get(UserAuthHook), db, async () => {
      const deleted = await testApp.module.get(DeleteUserUseCase).execute(userId);
      expect(deleted.isSuccess()).toBe(true);
    });
    const requested = await auth.api.requestEmailChangeEmailOTP({
      body: { newEmail: NEW_EMAIL },
      headers,
      asResponse: true,
    });
    expect(requested.status).toBe(200);
    const sent = sendEmail.mock.calls.at(-1)?.[0];

    // Through the handler a browser reaches, which answers what the route throws.
    const changed = await overtaken.handler(
      new Request(`http://localhost:3020/api/v1/auth${CHANGE_PATH}`, {
        method: "POST",
        headers: {
          cookie: headers.get("cookie") ?? "",
          origin: "http://localhost:3020",
          "content-type": "application/json",
        },
        body: JSON.stringify({ newEmail: NEW_EMAIL, otp: sent?.otp ?? "" }),
      }),
    );

    expect(changed.status).toBe(500);
    const [account] = await db
      .select({ email: users.email, emailVerified: users.emailVerified })
      .from(users)
      .where(eq(users.id, userId));
    expect(account).toEqual({ email: `deleted-${userId}@example.com`, emailVerified: false });
    expect(
      (await db.select().from(newsletterOperations)).map(({ kind, address }) => [kind, address]),
    ).toEqual([["erase", OLD_EMAIL]]);
    expect(await noticesFor(userId)).toEqual([]);
    expect(carry).not.toHaveBeenCalled();
  });

  it("creates no notice and moves no subscription for an account deleted before its carry", async () => {
    const { userId } = await signIn(NEW_EMAIL);
    await db.transaction((tx) => testApp.module.get(UserRepository).delete(tx, userId));

    await testApp.module.get(CarryEmailChangeUseCase).execute({
      userId,
      previousEmail: OLD_EMAIL,
      newEmail: NEW_EMAIL,
    });

    expect(await noticesFor(userId)).toEqual([]);
    expect(moveSubscription).not.toHaveBeenCalled();
  });

  describe("a deletion racing the notice", () => {
    const deleteOn = (database: typeof db, userId: string) =>
      database.transaction((tx) => testApp.module.get(UserRepository).delete(tx, userId));

    it("leaves no notice when the deletion commits between the move and the notice", async () => {
      const { userId } = await signIn(NEW_EMAIL);
      const deleter = createSecondaryDatabase();
      try {
        const repository = testApp.module.get(UserRepository);
        const move = repository.moveInvitations.bind(
          repository,
        ) as UserRepository["moveInvitations"];
        vi.spyOn(repository, "moveInvitations").mockImplementation(async (...args) => {
          const moved = await move(...args);
          await deleteOn(deleter.database, userId);
          return moved;
        });

        await testApp.module.get(CarryEmailChangeUseCase).execute({
          userId,
          previousEmail: OLD_EMAIL,
          newEmail: NEW_EMAIL,
        });

        expect(await noticesFor(userId)).toEqual([]);
      } finally {
        await deleter.close();
      }
    });

    it("leaves no notice when the deletion arrives while the notice is being written", async () => {
      const { userId } = await signIn(NEW_EMAIL);
      const deleter = createSecondaryDatabase();
      const observer = createSecondaryDatabase();
      // Released and settled however the test ends, so nothing is left holding a connection.
      let release: () => void = () => undefined;
      const started: Promise<unknown>[] = [];
      try {
        let written!: () => void;
        const insertDone = new Promise<void>((resolve) => {
          written = resolve;
        });
        const released = new Promise<void>((resolve) => {
          release = resolve;
        });
        const repository = testApp.module.get(NotificationRepository);
        const insert = repository.insertMany.bind(
          repository,
        ) as NotificationRepository["insertMany"];
        vi.spyOn(repository, "insertMany").mockImplementation(async (...args) => {
          const inserted = await insert(...args);
          written();
          await released;
          return inserted;
        });

        const carried = testApp.module.get(CarryEmailChangeUseCase).execute({
          userId,
          previousEmail: OLD_EMAIL,
          newEmail: NEW_EMAIL,
        });
        started.push(carried);
        await insertDone;
        const [{ pid }] = await deleter.database.execute<{ pid: number }>(
          sql`SELECT pg_backend_pid() AS pid`,
        );
        const deleted = deleteOn(deleter.database, userId);
        started.push(deleted);
        await vi.waitFor(
          async () => {
            const [{ waiting }] = await observer.database.execute<{ waiting: number }>(
              sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                  WHERE pid = ${pid} AND wait_event_type = 'Lock'`,
            );
            expect(Number(waiting)).toBeGreaterThan(0);
          },
          { timeout: 3000, interval: 50 },
        );
        release();
        await Promise.all([carried, deleted]);

        expect(await noticesFor(userId)).toEqual([]);
      } finally {
        release();
        await Promise.allSettled(started);
        await deleter.close();
        await observer.close();
      }
    });
    it("writes no notice that comes while a deletion holds the account", async () => {
      const { userId } = await signIn(NEW_EMAIL);
      const deleter = createSecondaryDatabase();
      const observer = createSecondaryDatabase();
      // Released and settled however the test ends, so nothing is left holding a connection.
      let proceed: () => void = () => undefined;
      const started: Promise<unknown>[] = [];
      try {
        // The dispatch runs on whichever pooled connection is free, so the wait is found by
        // what it waits on: the deleter's session.
        const [{ pid: deleterPid }] = await deleter.database.execute<{ pid: number }>(
          sql`SELECT pg_backend_pid() AS pid`,
        );
        let locked!: () => void;
        const accountLocked = new Promise<void>((resolve) => {
          locked = resolve;
        });
        const mayProceed = new Promise<void>((resolve) => {
          proceed = resolve;
        });
        const deleted = deleter.database.transaction(async (tx) => {
          await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
          locked();
          await mayProceed;
          await testApp.module.get(UserRepository).delete(tx, userId);
        });
        started.push(deleted);
        await accountLocked;

        // The notice itself, as the carry sends it once its move has gone through.
        const dispatched = testApp.module.get(NotificationDispatchService).dispatch({
          type: "email_address_changed",
          recipientIds: [userId],
          actorId: null,
          params: { previousEmail: OLD_EMAIL, newEmail: NEW_EMAIL },
        });
        started.push(dispatched);
        await vi.waitFor(
          async () => {
            const [{ waiting }] = await observer.database.execute<{ waiting: number }>(
              sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                  WHERE ${Number(deleterPid)} = ANY(pg_blocking_pids(pid))`,
            );
            expect(Number(waiting)).toBeGreaterThan(0);
          },
          { timeout: 3000, interval: 50 },
        );
        proceed();
        await Promise.all([deleted, dispatched]);

        expect(await noticesFor(userId)).toEqual([]);
      } finally {
        proceed();
        await Promise.allSettled(started);
        await deleter.close();
        await observer.close();
      }
    });
  });

  it("ends with the invitation at the address the account kept, and one notice, after two confirms at once", async () => {
    const secondary = createSecondaryDatabase();
    // Both confirms have read the old address and checked their codes before either writes.
    let arrived = 0;
    let releaseBoth!: () => void;
    const bothArrived = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });
    const barrier = async () => {
      arrived += 1;
      if (arrived === 2) releaseBoth();
      await bothArrived;
    };
    try {
      const hook = testApp.module.get(UserAuthHook);
      const first = buildAuth(hook, db, barrier);
      const other = buildAuth(hook, secondary.database, barrier);
      const { userId, headers } = await signIn(OLD_EMAIL);
      const invitation = await testApp.addOrganizationInvitation({
        organizationId: await testApp.createOrganization("Photosynthesis Lab"),
        email: OLD_EMAIL,
        inviterId: await testApp.createTestUser({ name: "Ivy Inviter" }),
      });
      const codeFor = async (newEmail: string) => {
        await auth.api.requestEmailChangeEmailOTP({ body: { newEmail }, headers });
        return sendEmail.mock.calls.at(-1)?.[0].otp ?? "";
      };
      const toB = await codeFor(NEW_EMAIL);
      const toC = await codeFor("amara@uu.nl");

      const answers = await Promise.all([
        first.api.changeEmailEmailOTP({
          body: { newEmail: NEW_EMAIL, otp: toB },
          headers,
          asResponse: true,
        }),
        other.api.changeEmailEmailOTP({
          body: { newEmail: "amara@uu.nl", otp: toC },
          headers,
          asResponse: true,
        }),
      ]);

      const [user] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId));
      const [moved] = await db
        .select()
        .from(organizationInvitations)
        .where(eq(organizationInvitations.id, invitation.id));
      expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
      expect(moved).toMatchObject({
        email: user.email,
        invitedEmail: OLD_EMAIL,
        status: "pending",
      });
      expect(await noticesFor(userId)).toEqual([
        expect.objectContaining({ params: { previousEmail: OLD_EMAIL, newEmail: user.email } }),
      ]);
    } finally {
      await secondary.close();
    }
  });

  describe("invitations seen from a second browser that still holds the old address", () => {
    /** An organization whose owner invites `email`. */
    async function invite(email: string) {
      const manager = await signIn(`ivy-${crypto.randomUUID()}@uu.nl`);
      const organization = await auth.api.createOrganization({
        body: { name: "Photosynthesis Lab", slug: `lab-${crypto.randomUUID().slice(0, 8)}` },
        headers: manager.headers,
      });
      const invitation = await auth.api.createInvitation({
        body: { email, role: "member", organizationId: organization.id },
        headers: manager.headers,
      });
      return { organizationId: organization.id, invitationId: invitation.id };
    }

    const membersOf = (organizationId: string, userId: string) =>
      db
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, organizationId),
            eq(organizationMembers.userId, userId),
          ),
        );

    const statusOf = async (invitationId: string) => {
      const [row] = await db
        .select({ status: organizationInvitations.status })
        .from(organizationInvitations)
        .where(eq(organizationInvitations.id, invitationId));
      return row.status;
    };

    it("cannot list, read, accept or reject an invitation sent to the given-up address", async () => {
      const first = await signIn(OLD_EMAIL);
      const second = await anotherBrowser(OLD_EMAIL);
      expect((await changeTo(NEW_EMAIL, first.headers)).status).toBe(200);
      const holder = await signIn(OLD_EMAIL);
      const { organizationId, invitationId } = await invite(OLD_EMAIL);

      const listed = await auth.api.listUserInvitations({ headers: second.headers });
      expect(listed.map(({ id }) => id)).not.toContain(invitationId);
      await expect(
        auth.api.getInvitation({ query: { id: invitationId }, headers: second.headers }),
      ).rejects.toThrow(/not the recipient/i);
      await expect(
        auth.api.acceptInvitation({ body: { invitationId }, headers: second.headers }),
      ).rejects.toThrow(/not the recipient/i);
      await expect(
        auth.api.rejectInvitation({ body: { invitationId }, headers: second.headers }),
      ).rejects.toThrow(/not the recipient/i);

      expect(await membersOf(organizationId, first.userId)).toEqual([]);
      expect(await statusOf(invitationId)).toBe("pending");
      const holderList = await auth.api.listUserInvitations({ headers: holder.headers });
      expect(holderList.map(({ id }) => id)).toContain(invitationId);
    });

    it("lists and accepts an invitation that moved with the account", async () => {
      const first = await signIn(OLD_EMAIL);
      const second = await anotherBrowser(OLD_EMAIL);
      const { organizationId, invitationId } = await invite(OLD_EMAIL);
      expect((await changeTo(NEW_EMAIL, first.headers)).status).toBe(200);

      const listed = await auth.api.listUserInvitations({ headers: second.headers });
      const accepted = await auth.api.acceptInvitation({
        body: { invitationId },
        headers: second.headers,
      });

      expect(listed.map(({ id }) => id)).toContain(invitationId);
      expect(accepted.invitation).toMatchObject({ status: "accepted", email: NEW_EMAIL });
      expect(await membersOf(organizationId, first.userId)).toHaveLength(1);
    });

    it("refuses a browser whose session is gone, though its cookie still carries a cached copy", async () => {
      const first = await signIn(OLD_EMAIL);
      const second = await anotherBrowser(OLD_EMAIL);
      expect((await changeTo(NEW_EMAIL, first.headers)).status).toBe(200);
      // Signed out everywhere; the second browser's cookie cache still holds the old address.
      await db.delete(sessions).where(eq(sessions.userId, first.userId));
      await signIn(OLD_EMAIL);
      const { organizationId, invitationId } = await invite(OLD_EMAIL);

      const asBrowser = (path: string, body?: unknown) =>
        auth.handler(
          new Request(`http://localhost:3020/api/v1/auth/organization/${path}`, {
            method: body ? "POST" : "GET",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3020",
              cookie: second.headers.get("cookie") ?? "",
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
          }),
        );

      for (const refused of [
        await asBrowser("list-user-invitations"),
        await asBrowser(`get-invitation?id=${invitationId}`),
        await asBrowser("accept-invitation", { invitationId }),
        await asBrowser("reject-invitation", { invitationId }),
      ]) {
        expect(refused.status).toBe(401);
        expect(await refused.json()).toMatchObject({ code: "UNAUTHORIZED" });
      }

      expect(await membersOf(organizationId, first.userId)).toEqual([]);
      expect(await statusOf(invitationId)).toBe("pending");
    });

    it("leaves a call with no session to the library's own refusal", async () => {
      await signIn(OLD_EMAIL);
      const { invitationId } = await invite(OLD_EMAIL);

      const unsigned = await auth.handler(
        new Request("http://localhost:3020/api/v1/auth/organization/accept-invitation", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost:3020" },
          body: JSON.stringify({ invitationId }),
        }),
      );

      expect(unsigned.status).toBe(401);
      expect(await statusOf(invitationId)).toBe("pending");
    });

    it("still lists by address for a server-side call that names one", async () => {
      await signIn(OLD_EMAIL);
      const { invitationId } = await invite(OLD_EMAIL);

      const listed = await auth.api.listUserInvitations({ query: { email: OLD_EMAIL } });

      expect(listed.map(({ id }) => id)).toContain(invitationId);
    });
  });
});
