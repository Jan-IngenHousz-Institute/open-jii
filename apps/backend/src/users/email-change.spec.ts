import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";

import { openJiiEmailOTP } from "@repo/auth/email-otp";
import { authSchema, sharedAuthOptions } from "@repo/auth/options";
import {
  accounts,
  and,
  db,
  eq,
  invitations,
  notifications,
  organizationInvitations,
  profiles,
  resourceGrants,
  users,
} from "@repo/database";

import { EmailAdapter } from "../common/modules/email/services/email.adapter";
import { MailchimpAdapter } from "../common/modules/mailchimp/mailchimp.adapter";
import { AppError, failure, success } from "../common/utils/fp-utils";
import { NotificationOutboxWorker } from "../notifications/application/services/notification-outbox.worker";
import { TestHarness } from "../test/test-harness";
import { CarryEmailChangeUseCase } from "./application/use-cases/carry-email-change/carry-email-change";
import { InvitationRepository } from "./core/repositories/user-invitation.repository";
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
function buildAuth(hook: UserAuthHook) {
  return betterAuth({
    ...sharedAuthOptions,
    secret: "email-change-spec-secret-0123456789abcdef",
    baseURL: "http://localhost:3020",
    database: drizzleAdapter(db, { provider: "pg", schema: authSchema }),
    plugins: [openJiiEmailOTP({ playReview: { email: undefined, otp: undefined }, sendEmail })],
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
    // Registration leaves a profile; the outbox emails only an account with an active one.
    await db
      .insert(profiles)
      .values({ userId: response.user.id, firstName: "Amara", lastName: "Mensah" });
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
      .mockResolvedValue(success(undefined));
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
    expect(moveSubscription).not.toHaveBeenCalled();
    expect(await noticesFor(userId)).toEqual([]);
  });
});
