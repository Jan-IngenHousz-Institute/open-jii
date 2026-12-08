import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { emailOTP } from "better-auth/plugins";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Database from "@repo/database";

import { openJiiOrganization } from "./plugin.ts";
import { withSentToAddresses } from "./sent-to-address.ts";

vi.mock("./invitation-email.ts", () => ({
  sendInvitationEmailUnlessAccountExists: vi.fn().mockResolvedValue(undefined),
}));

/**
 * Better Auth keeps its own rows in memory. openJII's own reads go through `db`, which is
 * replaced here with the tables kept real: the caller's role for the plugin's read gates, and
 * the address each moved invitation was sent to.
 */
const answers = { role: "owner", sentTo: [] as { id: string; invitedEmail: string }[] };
vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof Database>();
  const rowsFor = (table: unknown) =>
    table === actual.organizationMembers ? [{ role: answers.role }] : answers.sentTo;
  return {
    ...actual,
    db: {
      select: () => ({
        from: (table: unknown) => ({
          where: () => {
            const rows = Promise.resolve(rowsFor(table));
            return Object.assign(rows, { limit: () => rows });
          },
        }),
      }),
    },
  };
});

describe("withSentToAddresses", () => {
  const moved = { id: "inv-1", email: "amara@wur.nl", status: "pending" };
  const untouched = { id: "inv-2", email: "lukas@wur.nl", status: "rejected" };

  it("shows a moved invitation at the address it was sent to, and leaves the rest", () => {
    expect(
      withSentToAddresses([moved, untouched], new Map([["inv-1", "amara@knust.edu.gh"]])),
    ).toEqual([{ ...moved, email: "amara@knust.edu.gh" }, untouched]);
  });

  it("never passes on the stored column itself", () => {
    const [row] = withSentToAddresses(
      [{ ...moved, invitedEmail: "amara@knust.edu.gh" }],
      new Map([["inv-1", "amara@knust.edu.gh"]]),
    );

    expect(row).not.toHaveProperty("invitedEmail");
    expect(JSON.stringify(row)).not.toContain("amara@wur.nl");
  });
});

describe("what the organization plugin answers a manager about a moved invitation", () => {
  const SENT_TO = "amara@knust.edu.gh";
  const NOW_AT = "amara@wur.nl";

  function createAuth() {
    const auth = betterAuth({
      baseURL: "http://localhost:3020",
      basePath: "/api/v1/auth",
      secret: "sent-to-address-test-secret-0123456789abcdef",
      database: memoryAdapter({
        user: [],
        session: [],
        account: [],
        verification: [],
        organization: [],
        member: [],
        invitation: [],
        team: [],
        teamMember: [],
      }),
      plugins: [emailOTP({ sendVerificationOTP: () => Promise.resolve() }), openJiiOrganization()],
    });

    async function signIn(email: string) {
      await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
      const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
      const { headers } = await auth.api.signInEmailOTP({
        body: { email, otp: otp ?? "" },
        returnHeaders: true,
      });
      const cookie = headers
        .getSetCookie()
        .map((value) => value.split(";", 1)[0])
        .join("; ");
      return new Headers({ cookie });
    }

    return { auth, signIn };
  }

  /** An owner, a plain member, and two invitations: one its invitee has moved, one not. */
  async function organizationWithInvitations() {
    const { auth, signIn } = createAuth();
    const owner = await signIn("owner@example.com");
    const member = await signIn("member@example.com");
    const organization = await auth.api.createOrganization({
      body: { name: "Photosynthesis Lab", slug: "photosynthesis-lab" },
      headers: owner,
    });
    const { user } = (await auth.api.getSession({ headers: member })) ?? {};
    if (!user) throw new Error("Expected the member's session");
    await auth.api.addMember({
      body: { userId: user.id, organizationId: organization.id, role: "member" },
    });
    const moved = await auth.api.createInvitation({
      body: { email: NOW_AT, role: "member", organizationId: organization.id },
      headers: owner,
    });
    const untouched = await auth.api.createInvitation({
      body: { email: "lukas@wur.nl", role: "member", organizationId: organization.id },
      headers: owner,
    });
    answers.sentTo = [{ id: moved.id, invitedEmail: SENT_TO }];
    return { auth, owner, member, organizationId: organization.id, moved, untouched };
  }

  beforeEach(() => {
    answers.role = "owner";
    answers.sentTo = [];
  });

  it("lists a moved invitation at the address it was sent to, and the rest as they are", async () => {
    const { auth, owner, organizationId, moved, untouched } = await organizationWithInvitations();

    const listed = await auth.api.listInvitations({ query: { organizationId }, headers: owner });

    expect(listed.map(({ id, email }) => ({ id, email }))).toEqual(
      expect.arrayContaining([
        { id: moved.id, email: SENT_TO },
        { id: untouched.id, email: "lukas@wur.nl" },
      ]),
    );
    expect(JSON.stringify(listed)).not.toContain(NOW_AT);
  });

  it("shows the same in the full organization", async () => {
    const { auth, owner, organizationId, moved } = await organizationWithInvitations();

    const full = await auth.api.getFullOrganization({ query: { organizationId }, headers: owner });

    expect(full?.invitations).toContainEqual(
      expect.objectContaining({ id: moved.id, email: SENT_TO }),
    );
    expect(JSON.stringify(full)).not.toContain(NOW_AT);
  });

  it("answers a cancel with the address it was sent to", async () => {
    const { auth, owner, moved } = await organizationWithInvitations();

    const canceled = await auth.api.cancelInvitation({
      body: { invitationId: moved.id },
      headers: owner,
    });

    expect(canceled).toMatchObject({ id: moved.id, email: SENT_TO, status: "canceled" });
  });

  it("answers a new invitation, never moved, with the address it was sent to", async () => {
    const { auth, owner, organizationId } = await organizationWithInvitations();

    const invited = await auth.api.createInvitation({
      body: { email: "petra@uu.nl", role: "member", organizationId },
      headers: owner,
    });

    expect(invited).toMatchObject({ email: "petra@uu.nl", status: "pending" });
  });

  it("leaves a refusal as the library raised it", async () => {
    const { auth, owner } = await organizationWithInvitations();

    await expect(
      auth.api.cancelInvitation({ body: { invitationId: "no-such-invitation" }, headers: owner }),
    ).rejects.toThrow(/invitation not found/i);
  });

  it("leaves a plain member's full organization, which carries no invitations, as it is", async () => {
    const { auth, member, organizationId } = await organizationWithInvitations();
    answers.role = "member";

    const full = await auth.api.getFullOrganization({ query: { organizationId }, headers: member });

    expect(full).toMatchObject({ id: organizationId });
    expect(full).not.toHaveProperty("invitations");
  });

  it("leaves the answer for no organization at all as it is", async () => {
    // Added rather than signed up through the organization, so none is active for them.
    const { auth, member } = await organizationWithInvitations();

    expect(await auth.api.getFullOrganization({ headers: member })).toBeNull();
  });
});
