import type { AuthHookContext } from "@thallesp/nestjs-better-auth";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { emailOTP } from "better-auth/plugins";
import type { MockInstance } from "vitest";

import {
  hasAccountForEmail,
  openJiiOrganization,
  rethrowAsOrganizationInUse,
} from "@repo/auth/organization";
import {
  and,
  benchInstrumentDeclarationRevisions,
  benchInstrumentDeclarations,
  db,
  eq,
  ensurePersonalOrganization,
  notifications,
  organizationInvitations,
  organizationMembers,
  organizations,
  resourceGrants,
  sql,
  teams,
} from "@repo/database";
import * as schema from "@repo/database/schema";

import { EmailAdapter } from "../common/modules/email/services/email.adapter";
import { success } from "../common/utils/fp-utils";
import { queuedDeliveriesFor } from "../test/notification-deliveries";
import { TestHarness } from "../test/test-harness";
import { UserRepository } from "../users/core/repositories/user.repository";
import { NotifyOrganizationInvitationAcceptedUseCase } from "./application/use-cases/notify-organization-invitation-accepted/notify-organization-invitation-accepted";
import { NotifyOrganizationInviteeUseCase } from "./application/use-cases/notify-organization-invitee/notify-organization-invitee";
import { NotifyOrganizationMemberRemovedUseCase } from "./application/use-cases/notify-organization-member-removed/notify-organization-member-removed";
import { NotifyOrganizationRoleChangedUseCase } from "./application/use-cases/notify-organization-role-changed/notify-organization-role-changed";
import { OrganizationAuthHook } from "./presentation/hooks/organization-auth.hook";

/**
 * The backend's `@AfterHook` methods on `OrganizationAuthHook`, reached the way the Nest
 * adapter reaches them: as one handler on the instance's own `hooks.after`, which runs
 * before any plugin after-hook. Installed for the whole file and inert until a test
 * assigns `organizationHook`, so every other call in here behaves exactly as before.
 *
 * This is the only place in the backend suite where the real endpoints run —
 * `src/test/setup.ts` mocks `@repo/auth/server` down to `getSession`, so no
 * `TestHarness` spec can reach them — which makes it the only proof that the paths
 * match, that `ctx.context.returned` carries the rows the hooks narrow on, that the
 * session is on the context, and that a refused call reaches the hook as an `APIError`.
 */
let organizationHook: OrganizationAuthHook | null = null;

const AFTER_HOOKS = new Map<
  string,
  (hook: OrganizationAuthHook, ctx: AuthHookContext) => Promise<void>
>([
  ["/organization/invite-member", (hook, ctx) => hook.notifyInvitee(ctx)],
  ["/organization/accept-invitation", (hook, ctx) => hook.notifyInvitationAccepted(ctx)],
  ["/organization/update-member-role", (hook, ctx) => hook.notifyRoleChanged(ctx)],
  ["/organization/remove-member", (hook, ctx) => hook.notifyMemberRemoved(ctx)],
]);
/** What the endpoint handed the after-hook, in call order. */
const returnedToHook: unknown[] = [];

/**
 * The backend suite mocks `@repo/auth/server` down to `getSession`, so none of the
 * organization plugin's configuration or protection hooks executes anywhere else in
 * it. This file drives them for real: a genuine Better Auth instance, wired to the
 * same test database, carrying the same organization plugin the server config uses.
 *
 * Only the surrounding instance is rebuilt (session handling, email OTP sign-in);
 * everything under test — the permission matrix, the additional fields, the limits
 * and every hook — comes from `openJiiOrganization()` itself. `generateId: false`
 * is mirrored because Better Auth infers invitation-verification behaviour from it.
 */
const auth = betterAuth({
  secret: "test-secret",
  baseURL: "http://localhost:3020",
  basePath: "/api/v1/auth",
  emailAndPassword: { enabled: false },
  advanced: { database: { generateId: false } },
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.users,
      session: schema.sessions,
      account: schema.accounts,
      verification: schema.verifications,
      organization: schema.organizations,
      member: schema.organizationMembers,
      invitation: schema.organizationInvitations,
      team: schema.teams,
      teamMember: schema.teamMembers,
    },
  }),
  plugins: [
    emailOTP({
      // Delivery is irrelevant here; the code is read back from the database.
      sendVerificationOTP: () => Promise.resolve(),
    }),
    openJiiOrganization(),
  ],
  hooks: {
    // One middleware for the whole instance, matching on the path itself — the exact
    // shape the Nest adapter builds, which chains every `@AfterHook` method into this
    // single `hooks.after` and compares `ctx.path` by equality.
    after: createAuthMiddleware(async (ctx) => {
      const route = AFTER_HOOKS.get(ctx.path);
      if (!organizationHook || !route) return;
      returnedToHook.push(ctx.context.returned);
      await route(organizationHook, ctx);
    }),
  },
});

interface Signed {
  userId: string;
  email: string;
  headers: Headers;
}

/** Sign a brand-new account in over email OTP and keep its session cookie. */
async function signIn(label: string): Promise<Signed> {
  const email = `${label}-${crypto.randomUUID()}@example.com`;
  await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
  if (!otp) throw new Error("No sign-in OTP was stored");

  const { headers, response } = await auth.api.signInEmailOTP({
    body: { email, otp },
    returnHeaders: true,
  });

  const cookie = headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");

  return { userId: response.user.id, email, headers: new Headers({ cookie }) };
}

const uniqueSlug = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

/**
 * Better Auth's own refusals, matched on the message it raises. Matched exactly
 * rather than with a bare `rejects.toThrow()` so a broken fixture — which surfaces
 * as `Member not found` from the endpoint under test — cannot pass as the refusal
 * the test claims to be pinning.
 */
const NOT_ALLOWED_TO_UPDATE_ORGANIZATION = /not allowed to update this organization/i;
const NOT_ALLOWED_TO_UPDATE_MEMBER = /not allowed to update this member/i;
const NOT_ALLOWED_TO_INVITE_WITH_ROLE = /not allowed to invite a user with this role/i;
const ONLY_OWNER = /cannot leave the organization as the only owner/i;
const WITHOUT_AN_OWNER = /cannot leave the organization without an owner/i;
const NOT_A_CANONICAL_ROLE = /Role must be exactly one of owner, admin, member/;

const PADDED_OWNER_ROLES = [" owner", "owner "];
const MULTIPLE_ROLES = ["admin,member", "admin, member"];

const asRole = <T>(role: string | string[]) => role as T;

describe("organization plugin configuration and protection hooks", () => {
  const testApp = TestHarness.App;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function createOrganization(owner: Signed, overrides: Record<string, unknown> = {}) {
    return auth.api.createOrganization({
      body: { name: "Photosynthesis Lab", slug: uniqueSlug("lab"), ...overrides },
      headers: owner.headers,
    });
  }

  /** An organization with its owner plus a second member holding `admin`. */
  async function orgWithAdmin() {
    const owner = await signIn("owner");
    const admin = await signIn("admin");
    const org = await createOrganization(owner);

    const adminMember = await auth.api.addMember({
      body: { userId: admin.userId, organizationId: org.id, role: "admin" },
    });
    // Asserted, not assumed: every refusal below is only meaningful if the caller
    // really is an admin of this organization.
    expect(adminMember).toMatchObject({
      organizationId: org.id,
      userId: admin.userId,
      role: "admin",
    });

    const [ownerMember] = await testApp.database
      .select({ id: organizationMembers.id })
      .from(organizationMembers)
      .where(
        and(
          eq(organizationMembers.organizationId, org.id),
          eq(organizationMembers.userId, owner.userId),
        ),
      );

    return { owner, admin, org, adminMemberId: adminMember.id, ownerMemberId: ownerMember.id };
  }

  /** An organization with an owner, an admin, a plain member and one pending invitation. */
  async function orgWithPlainMember() {
    const { owner, admin, org } = await orgWithAdmin();
    const member = await signIn("member");

    const memberRow = await auth.api.addMember({
      body: { userId: member.userId, organizationId: org.id, role: "member" },
    });
    // Asserted, not assumed: the refusals below only mean anything if this caller
    // really is a member of this organization.
    expect(memberRow).toMatchObject({ organizationId: org.id, role: "member" });

    const invitation = await auth.api.createInvitation({
      body: { email: "invitee@example.com", role: "member", organizationId: org.id },
      headers: owner.headers,
    });

    return { owner, admin, member, org, invitation };
  }

  /**
   * What a refused call tells its caller, and nothing else. Two probes that differ
   * only in whether their target exists have to reduce to the same value here.
   */
  async function refusalOf(call: Promise<unknown>) {
    try {
      await call;
    } catch (error) {
      const { status, statusCode, body } = error as APIError;
      return { status, statusCode, body };
    }
    throw new Error("The call was answered rather than refused");
  }

  const hookFromModule = () =>
    new OrganizationAuthHook(
      testApp.database,
      testApp.module.get(NotifyOrganizationInviteeUseCase),
      testApp.module.get(NotifyOrganizationInvitationAcceptedUseCase),
      testApp.module.get(NotifyOrganizationRoleChangedUseCase),
      testApp.module.get(NotifyOrganizationMemberRemovedUseCase),
    );

  const invitationsOf = (organizationId: string) =>
    testApp.database
      .select({
        id: organizationInvitations.id,
        role: organizationInvitations.role,
        status: organizationInvitations.status,
      })
      .from(organizationInvitations)
      .where(eq(organizationInvitations.organizationId, organizationId));

  describe("slug guard", () => {
    it.each(["Lab", "my lab", "my_lab", "-lab", "lab-", "lab.io"])(
      "refuses to create an organization with the slug %s",
      async (slug) => {
        const owner = await signIn("owner");

        await expect(createOrganization(owner, { slug })).rejects.toThrow(/lowercase letters/);
      },
    );

    it("refuses the reserved personal-workspace namespace", async () => {
      const owner = await signIn("owner");

      // Well-formed and unique, so Better Auth alone would accept it — and the
      // result would be an organization the whole product surface treats as a
      // personal workspace: unlistable, memberless and undeletable.
      await expect(createOrganization(owner, { slug: "personal-lab" })).rejects.toThrow(
        /reserved for personal workspaces/,
      );
    });

    it("refuses to rename an organization into an invalid slug", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);

      await expect(
        auth.api.updateOrganization({
          body: { organizationId: org.id, data: { slug: "personal-lab" } },
          headers: owner.headers,
        }),
      ).rejects.toThrow(/reserved for personal workspaces/);
    });

    it("accepts a well-formed slug", async () => {
      const owner = await signIn("owner");

      const org = await createOrganization(owner, { slug: "photosynthesis-lab-2" });

      expect(org.slug).toBe("photosynthesis-lab-2");
    });
  });

  /**
   * Visibility is chosen when the organization is created, and this is the only place
   * that path is actually executed: everywhere else the client is mocked, and that
   * Better Auth admits `visibility` into a create body at all rests on it being a
   * registered `additionalField` plus a `beforeCreateOrganization` hook whose returned
   * `data` reaches the insert. Both were established by reading Better Auth's source;
   * these go through `auth.api` against a real database, so they are the proof.
   */
  describe("directory visibility", () => {
    it("stores the visibility the create body asked for", async () => {
      const owner = await signIn("owner");

      const org = await createOrganization(owner, { visibility: "public" });

      const [stored] = await testApp.database
        .select({ visibility: organizations.visibility })
        .from(organizations)
        .where(eq(organizations.id, org.id));
      expect(stored.visibility).toBe("public");
    });

    it("lands private when the create body does not say", async () => {
      const owner = await signIn("owner");

      const org = await createOrganization(owner);

      // The hook writes on every create, so this is its default rather than the
      // column's — the two agree, and only one of them is the product rule.
      const [stored] = await testApp.database
        .select({ visibility: organizations.visibility })
        .from(organizations)
        .where(eq(organizations.id, org.id));
      expect(stored.visibility).toBe("private");
    });

    it("refuses a create visibility that is not one of the two states", async () => {
      const owner = await signIn("owner");

      // Refused rather than quietly defaulted: a typo that lands private would
      // publish nothing, but one the other way would, and neither is what was asked.
      await expect(createOrganization(owner, { visibility: "listed" })).rejects.toThrow(
        /'private' or 'public'/,
      );
    });

    it("lets an owner publish the organization", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);

      await auth.api.updateOrganization({
        body: { organizationId: org.id, data: { visibility: "public" } },
        headers: owner.headers,
      });

      // Registered as an organization additionalField: without that the plugin's
      // zod body strips the key and the update 200s while changing nothing.
      const [stored] = await testApp.database
        .select({ visibility: organizations.visibility })
        .from(organizations)
        .where(eq(organizations.id, org.id));
      expect(stored.visibility).toBe("public");
    });

    it("refuses a visibility that is not one of the two states", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);

      await expect(
        auth.api.updateOrganization({
          body: { organizationId: org.id, data: { visibility: "listed" } },
          headers: owner.headers,
        }),
      ).rejects.toThrow(/'private' or 'public'/);
    });
  });

  describe("the ROR link", () => {
    it("cannot be written through the organization update", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      await testApp.database
        .update(organizations)
        .set({ rorId: "04qw24q55" })
        .where(eq(organizations.id, org.id));

      // Not an additionalField, so the plugin's body drops it: only the link route, which
      // reads the record from ROR first, may store an identifier.
      await auth.api.updateOrganization({
        body: {
          organizationId: org.id,
          data: { name: "Renamed Lab", rorId: "05xvt9f17" } as { name: string },
        },
        headers: owner.headers,
      });

      const [stored] = await testApp.database
        .select({ name: organizations.name, rorId: organizations.rorId })
        .from(organizations)
        .where(eq(organizations.id, org.id));
      expect(stored).toEqual({ name: "Renamed Lab", rorId: "04qw24q55" });
    });
  });

  describe("organization settings are owner-only", () => {
    it("refuses an admin renaming the organization", async () => {
      const { admin, org } = await orgWithAdmin();

      // Better Auth's default admin role carries `organization: ["update"]`; ours
      // deliberately does not, so settings really are the owner's alone.
      await expect(
        auth.api.updateOrganization({
          body: { organizationId: org.id, data: { name: "Taken over" } },
          headers: admin.headers,
        }),
      ).rejects.toThrow(NOT_ALLOWED_TO_UPDATE_ORGANIZATION);
    });

    it("refuses an admin publishing the organization", async () => {
      const { admin, org } = await orgWithAdmin();

      await expect(
        auth.api.updateOrganization({
          body: { organizationId: org.id, data: { visibility: "public" } },
          headers: admin.headers,
        }),
      ).rejects.toThrow(NOT_ALLOWED_TO_UPDATE_ORGANIZATION);
    });

    it("still lets an admin manage members and teams", async () => {
      const { admin, org } = await orgWithAdmin();

      const team = await auth.api.createTeam({
        body: { name: "Field crew", organizationId: org.id },
        headers: admin.headers,
      });

      expect(team.organizationId).toBe(org.id);
    });
  });

  describe("personal workspaces are outside the organization surface", () => {
    async function personalWorkspace() {
      const user = await signIn("solo");
      const organizationId = await ensurePersonalOrganization(testApp.database, {
        id: user.userId,
      });
      return { user, organizationId };
    }

    it("refuses to change its settings", async () => {
      const { user, organizationId } = await personalWorkspace();

      await expect(
        auth.api.updateOrganization({
          body: { organizationId, data: { name: "My lab" } },
          headers: user.headers,
        }),
      ).rejects.toThrow(/Personal workspaces have no settings/);
    });

    it("refuses to publish it to the directory", async () => {
      const { user, organizationId } = await personalWorkspace();

      await expect(
        auth.api.updateOrganization({
          body: { organizationId, data: { visibility: "public" } },
          headers: user.headers,
        }),
      ).rejects.toThrow(/Personal workspaces have no settings/);
    });

    it("refuses to invite anyone into it", async () => {
      const { user, organizationId } = await personalWorkspace();

      await expect(
        auth.api.createInvitation({
          body: { email: "someone@example.com", role: "member", organizationId },
          headers: user.headers,
        }),
      ).rejects.toThrow(/Personal workspaces have no members to invite/);
    });

    it("refuses to add a member to it", async () => {
      const { organizationId } = await personalWorkspace();
      const other = await signIn("other");

      await expect(
        auth.api.addMember({
          body: { userId: other.userId, organizationId, role: "member" },
        }),
      ).rejects.toThrow(/Personal workspaces have no members/);
    });

    it("refuses to create a team in it", async () => {
      const { user, organizationId } = await personalWorkspace();

      await expect(
        auth.api.createTeam({
          body: { name: "Just me", organizationId },
          headers: user.headers,
        }),
      ).rejects.toThrow(/Personal workspaces have no teams/);
    });

    it("refuses to leave it", async () => {
      const { user, organizationId } = await personalWorkspace();

      // Better Auth's sole-owner rule is what refuses it here, and it always will
      // for a workspace of one. The backend adds a hook on the same path so the
      // refusal is about the workspace rather than the head count; that hook is
      // covered separately, since it is Nest wiring rather than plugin config.
      await expect(
        auth.api.leaveOrganization({
          body: { organizationId },
          headers: user.headers,
        }),
      ).rejects.toThrow(ONLY_OWNER);
    });
  });

  describe("deleting an organization", () => {
    /** Every table an organization can own something in, with how to seed one. */
    const OWNED_RESOURCES: [
      string,
      (userId: string, organizationId: string) => Promise<unknown>,
    ][] = [
      [
        "experiment",
        (userId, organizationId) => testApp.createExperiment({ name: "E", userId, organizationId }),
      ],
      [
        "macro",
        (createdBy, organizationId) =>
          testApp.createMacro({ name: "M", createdBy, organizationId }),
      ],
      [
        "protocol",
        (createdBy, organizationId) =>
          testApp.createProtocol({ name: "P", createdBy, organizationId }),
      ],
      [
        "workbook",
        (createdBy, organizationId) =>
          testApp.createWorkbook({ name: "W", createdBy, organizationId }),
      ],
      [
        "device",
        (createdBy, organizationId) => testApp.createIotDevice({ createdBy, organizationId }),
      ],
    ];

    it.each(OWNED_RESOURCES)("refuses while the organization still owns a %s", async (_, seed) => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      await seed(owner.userId, org.id);

      // Nothing cascades: a device carries a live AWS Thing and certificate that
      // only its own delete path tears down, and published work should not
      // disappear behind one confirm dialog.
      await expect(
        auth.api.deleteOrganization({
          body: { organizationId: org.id },
          headers: owner.headers,
        }),
      ).rejects.toThrow(/still owns 1 resource/);

      expect(
        await testApp.database
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.id, org.id)),
      ).toHaveLength(1);
    });

    it("counts every type it still owns in the refusal", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      await testApp.createMacro({ name: "M", createdBy: owner.userId, organizationId: org.id });
      await testApp.createMacro({ name: "M2", createdBy: owner.userId, organizationId: org.id });
      await testApp.createIotDevice({ createdBy: owner.userId, organizationId: org.id });

      await expect(
        auth.api.deleteOrganization({
          body: { organizationId: org.id },
          headers: owner.headers,
        }),
      ).rejects.toThrow(/still owns 3 resources \(2 macros, 1 device\)/);
    });

    /**
     * The count runs before Better Auth opens its delete transaction, so a resource
     * transferred in afterwards is not in it. `ON DELETE RESTRICT` is what saves that
     * resource — the delete fails on the constraint instead of taking it along — but
     * on its own that surfaces as Postgres's own wording and a 500.
     *
     * The window is made deterministic with a trigger, because it opens inside a
     * transaction this process has no handle on. It fires between the count and the
     * `DELETE`, which is exactly where a transfer lands — with one difference from a
     * real transfer: the row it writes dies with the aborted transaction, so the
     * re-count behind the refusal finds nothing left to name. The test below covers
     * the wording a committed transfer gets.
     */
    it("answers a resource that lands after the count with the same refusal", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);

      // `sql.raw`: a bind parameter inside the dollar-quoted body is a parameter of
      // the CREATE FUNCTION statement, which Postgres cannot type.
      await testApp.database.execute(
        sql.raw(`
          CREATE FUNCTION race_a_resource_in() RETURNS trigger AS $fn$
          BEGIN
            INSERT INTO experiments ("name", "created_by", "organization_id")
            SELECT 'Transferred In', '${owner.userId}'::uuid, OLD."id";
            RETURN OLD;
          END $fn$ LANGUAGE plpgsql;
        `),
      );
      try {
        await testApp.database.execute(sql`
          CREATE TRIGGER race_a_resource_in BEFORE DELETE ON organizations
          FOR EACH ROW EXECUTE FUNCTION race_a_resource_in()
        `);

        const refusal = await refusalOf(
          auth.api.deleteOrganization({
            body: { organizationId: org.id },
            headers: owner.headers,
          }),
        );

        // Something the caller can act on, in the same class as the pre-flight's own
        // refusal — not a 500 carrying `update or delete on table "organizations"
        // violates foreign key constraint`.
        expect(refusal.status).toBe("BAD_REQUEST");
        expect(refusal.body?.message).toMatch(/still owns resources\. Transfer or delete them/);
        expect(
          await testApp.database
            .select({ id: organizations.id })
            .from(organizations)
            .where(eq(organizations.id, org.id)),
        ).toHaveLength(1);
      } finally {
        await testApp.database.execute(
          sql`DROP TRIGGER IF EXISTS race_a_resource_in ON organizations`,
        );
        await testApp.database.execute(sql`DROP FUNCTION IF EXISTS race_a_resource_in()`);
      }
    });

    /**
     * A transfer that commits inside the window is still there when the translation
     * re-counts, so the raced refusal reads exactly like the pre-flight's. Driven
     * directly because there is no way to commit from another transaction while Better
     * Auth's delete holds the row.
     */
    it("names what is in the way when the raced-in resource is still there", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      await testApp.createMacro({ name: "M", createdBy: owner.userId, organizationId: org.id });

      const refusal = await rethrowAsOrganizationInUse(org.id, {
        code: "23503",
        message: 'violates foreign key constraint "macros_organization_id_organizations_id_fk"',
      }).catch((error: APIError) => error);

      expect(refusal.message).toMatch(/still owns 1 resource \(1 macro\)/);
    });

    it("leaves an error that is not a constraint failure alone", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      const unrelated = new Error("connection terminated");

      // Only `foreign_key_violation` means "something still points at this row".
      // Anything else is a fault, and dressing it up as a refusal would hide it.
      await expect(rethrowAsOrganizationInUse(org.id, unrelated)).rejects.toBe(unrelated);
    });

    it("refuses to delete a personal workspace", async () => {
      const user = await signIn("solo");
      const organizationId = await ensurePersonalOrganization(testApp.database, {
        id: user.userId,
      });

      await expect(
        auth.api.deleteOrganization({
          body: { organizationId },
          headers: user.headers,
        }),
      ).rejects.toThrow(/Personal workspaces cannot be deleted/);
    });

    it("refuses an admin, so deletion stays the owner's alone", async () => {
      const { admin, org } = await orgWithAdmin();

      // Better Auth checks `organization:delete`, which our admin role does not
      // carry — the hook never even runs.
      await expect(
        auth.api.deleteOrganization({
          body: { organizationId: org.id },
          headers: admin.headers,
        }),
      ).rejects.toThrow(/not allowed to delete this organization/i);
    });

    it("deletes an empty organization and leaves no grant naming it behind", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      const team = await auth.api.createTeam({
        body: { name: "Field crew", organizationId: org.id },
        headers: owner.headers,
      });
      // Something the organization was granted access to but does not own — the
      // rows that survive it, since `resource_grants.grantee_id` has no foreign
      // key and nothing cascades from the grantee side.
      const macro = await testApp.createMacro({ name: "M", createdBy: owner.userId });
      await testApp.addResourceGrant({
        resourceType: "macro",
        resourceId: macro.id,
        granteeType: "organization",
        granteeId: org.id,
        role: "viewer",
      });
      // Seeded straight in: no product path leaves a team grant on a resource the
      // team's organization does not own, which is exactly why nothing else would
      // ever come back for this row.
      await testApp.addResourceGrant({
        resourceType: "macro",
        resourceId: macro.id,
        granteeType: "team",
        granteeId: team.id,
        role: "viewer",
      });
      // A person's own grant on the same resource. The teardown is scoped to the
      // organization and its teams, and a member losing their organization must not
      // cost them access they hold in their own name.
      const collaborator = await signIn("collaborator");
      await testApp.addResourceGrant({
        resourceType: "macro",
        resourceId: macro.id,
        granteeType: "user",
        granteeId: collaborator.userId,
        role: "viewer",
      });

      await auth.api.deleteOrganization({
        body: { organizationId: org.id },
        headers: owner.headers,
      });

      // Only the two rows naming the organization and its team are gone; the
      // person's own grant is untouched.
      expect(
        await testApp.database
          .select({
            granteeType: resourceGrants.granteeType,
            granteeId: resourceGrants.granteeId,
          })
          .from(resourceGrants)
          .where(eq(resourceGrants.resourceId, macro.id)),
      ).toEqual([{ granteeType: "user", granteeId: collaborator.userId }]);
    });

    // Rigs and runs elsewhere name a declared bench instrument, so it outlives its organization.
    it("keeps the organization's declared instruments and their revisions, with no owner", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      const [declaration] = await testApp.database
        .insert(benchInstrumentDeclarations)
        .values({ organizationId: org.id, createdBy: owner.userId })
        .returning();
      const content: Omit<typeof benchInstrumentDeclarationRevisions.$inferInsert, "revision"> = {
        declarationId: declaration.id,
        name: "Rigol lamp supply",
        identityCommand: "*IDN?",
        identityText: "RIGOL",
        baudRate: 9600,
        lineEnding: "crlf",
        setpoints: [],
        readings: [],
        isReference: false,
        safeCommand: "OUTP OFF",
        createdBy: owner.userId,
      };
      await testApp.database.insert(benchInstrumentDeclarationRevisions).values([
        { ...content, revision: 1 },
        { ...content, revision: 2 },
      ]);

      await auth.api.deleteOrganization({
        body: { organizationId: org.id },
        headers: owner.headers,
      });

      expect(
        await testApp.database
          .select({ organizationId: benchInstrumentDeclarations.organizationId })
          .from(benchInstrumentDeclarations)
          .where(eq(benchInstrumentDeclarations.id, declaration.id)),
      ).toEqual([{ organizationId: null }]);
      expect(
        await testApp.database
          .select({ revision: benchInstrumentDeclarationRevisions.revision })
          .from(benchInstrumentDeclarationRevisions)
          .where(eq(benchInstrumentDeclarationRevisions.declarationId, declaration.id))
          .orderBy(benchInstrumentDeclarationRevisions.revision),
      ).toEqual([{ revision: 1 }, { revision: 2 }]);
    });

    it("keeps the grants when the delete is refused", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      const macro = await testApp.createMacro({ name: "M", createdBy: owner.userId });
      await testApp.addResourceGrant({
        resourceType: "macro",
        resourceId: macro.id,
        granteeType: "organization",
        granteeId: org.id,
        role: "viewer",
      });
      // Owning a device blocks the delete; the teardown must not have run anyway.
      await testApp.createIotDevice({ createdBy: owner.userId, organizationId: org.id });

      await expect(
        auth.api.deleteOrganization({
          body: { organizationId: org.id },
          headers: owner.headers,
        }),
      ).rejects.toThrow(/still owns/);

      expect(
        await testApp.database
          .select({ id: resourceGrants.id })
          .from(resourceGrants)
          .where(eq(resourceGrants.resourceId, macro.id)),
      ).toHaveLength(1);
    });
  });

  describe("teams", () => {
    it("deletes the grants naming a team when the team goes", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      const team = await auth.api.createTeam({
        body: { name: "Field crew", organizationId: org.id },
        headers: owner.headers,
      });
      const macro = await testApp.createMacro({
        name: "M",
        createdBy: owner.userId,
        organizationId: org.id,
      });
      await testApp.addResourceGrant({
        resourceType: "macro",
        resourceId: macro.id,
        granteeType: "team",
        granteeId: team.id,
        role: "viewer",
      });

      await auth.api.removeTeam({
        body: { teamId: team.id, organizationId: org.id },
        headers: owner.headers,
      });

      expect(
        await testApp.database
          .select({ id: resourceGrants.id })
          .from(resourceGrants)
          .where(eq(resourceGrants.resourceId, macro.id)),
      ).toEqual([]);
    });

    it("creates no default team with the organization", async () => {
      const owner = await signIn("owner");

      const org = await createOrganization(owner);

      // With `teams.enabled` and no `defaultTeam` setting, Better Auth would create
      // a team named after the organization and put the creator in it — a team
      // nobody made, showing up in the teams list and the grantee picker.
      expect(
        await testApp.database
          .select({ id: teams.id })
          .from(teams)
          .where(eq(teams.organizationId, org.id)),
      ).toEqual([]);
    });
  });

  describe("invitations", () => {
    describe("invitation visibility", () => {
      it("refuses a plain member the organization's pending invitations", async () => {
        const { member, org } = await orgWithPlainMember();

        await expect(
          auth.api.listInvitations({ query: { organizationId: org.id }, headers: member.headers }),
        ).rejects.toThrow(/owners and admins can see its pending invitations/i);
      });

      it("refuses a stranger with the same answer as a member", async () => {
        const { org } = await orgWithPlainMember();
        const stranger = await signIn("stranger");

        // Identical refusal on purpose: which of the two the caller is would itself
        // say whether an organization with that id exists.
        await expect(
          auth.api.listInvitations({
            query: { organizationId: org.id },
            headers: stranger.headers,
          }),
        ).rejects.toThrow(/owners and admins can see its pending invitations/i);
      });

      it.each(["owner", "admin"] as const)("still lets an %s read them", async (role) => {
        const context = await orgWithPlainMember();
        const caller = role === "owner" ? context.owner : context.admin;

        const invitations = await auth.api.listInvitations({
          query: { organizationId: context.org.id },
          headers: caller.headers,
        });

        expect(invitations).toEqual([
          expect.objectContaining({ id: context.invitation.id, email: "invitee@example.com" }),
        ]);
      });

      it("lists pending invitations for the roles each manager can grant", async () => {
        const { owner, admin, org } = await orgWithAdmin();
        const ownerInvite = await auth.api.createInvitation({
          body: { email: "successor@example.com", role: "owner", organizationId: org.id },
          headers: owner.headers,
        });
        const memberInvite = await auth.api.createInvitation({
          body: { email: "newcomer@example.com", role: "member", organizationId: org.id },
          headers: owner.headers,
        });

        for (const [caller, expectedIds] of [
          [owner, [ownerInvite.id, memberInvite.id]],
          [admin, [memberInvite.id]],
        ] as const) {
          const query = { organizationId: org.id };
          const listed = await auth.api.listInvitations({ query, headers: caller.headers });
          const full = await auth.api.getFullOrganization({ query, headers: caller.headers });

          expect(listed.map(({ id }) => id).sort()).toEqual([...expectedIds].sort());
          expect(full?.invitations.map(({ id }) => id).sort()).toEqual([...expectedIds].sort());
        }

        const rows = await invitationsOf(org.id);
        expect(rows).toHaveLength(2);
        expect(rows).toEqual(
          expect.arrayContaining([
            { id: ownerInvite.id, role: "owner", status: "pending" },
            { id: memberInvite.id, role: "member", status: "pending" },
          ]),
        );
      });

      // Better Auth uses `||` to fall back from an empty `organizationId` to the
      // session's active organization, so the hook checks the same organization as the endpoint.
      it("refuses a plain member an empty organizationId behind their active organization", async () => {
        const { member, org } = await orgWithPlainMember();
        const active = await auth.api.setActiveOrganization({
          body: { organizationId: org.id },
          headers: member.headers,
        });
        // Asserted, not assumed: with no active organization the endpoint refuses on
        // Better Auth's own missing-id branch and the test would pass for free.
        expect(active).toMatchObject({ id: org.id });

        await expect(
          auth.api.listInvitations({ query: { organizationId: "" }, headers: member.headers }),
        ).rejects.toThrow(/owners and admins can see its pending invitations/i);
      });
    });

    describe("invitation cancellation", () => {
      it.each(["owner", " owner ", "member, owner"])(
        "keeps a pending invitation with role %j when an admin tries to cancel it",
        async (role) => {
          const { owner, admin, org } = await orgWithAdmin();
          const otherOrg = await createOrganization(admin);
          const active = await auth.api.setActiveOrganization({
            body: { organizationId: otherOrg.id },
            headers: admin.headers,
          });
          expect(active?.id).toBe(otherOrg.id);
          const invitation = await auth.api.createInvitation({
            body: { email: "successor@example.com", role: "owner", organizationId: org.id },
            headers: owner.headers,
          });
          await testApp.database
            .update(organizationInvitations)
            .set({ role })
            .where(eq(organizationInvitations.id, invitation.id));

          await expect(
            auth.api.cancelInvitation({
              body: { invitationId: invitation.id },
              headers: admin.headers,
            }),
          ).rejects.toMatchObject({
            statusCode: 403,
            body: { message: "Only an organization owner can cancel an owner invitation." },
          });
          expect(await invitationsOf(org.id)).toEqual([
            { id: invitation.id, role, status: "pending" },
          ]);
        },
      );

      it.each([
        ["owner", "owner"],
        ["admin", "admin"],
        ["admin", "member"],
      ] as const)("lets an %s cancel an invitation for %s", async (actor, role) => {
        const { owner, admin, org } = await orgWithAdmin();
        const invitation = await auth.api.createInvitation({
          body: { email: "invitee@example.com", role, organizationId: org.id },
          headers: owner.headers,
        });

        const canceled = await auth.api.cancelInvitation({
          body: { invitationId: invitation.id },
          headers: (actor === "owner" ? owner : admin).headers,
        });

        expect(canceled?.status).toBe("canceled");
        expect(await invitationsOf(org.id)).toEqual([
          { id: invitation.id, role, status: "canceled" },
        ]);
      });
    });

    it("expires an invitation 48 hours out", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);

      const invitation = await auth.api.createInvitation({
        body: { email: "invitee@example.com", role: "member", organizationId: org.id },
        headers: owner.headers,
      });

      const hours = (invitation.expiresAt.getTime() - Date.now()) / (60 * 60 * 1000);
      expect(hours).toBeGreaterThan(47);
      expect(hours).toBeLessThan(49);
    });

    it("lets an unverified account accept its invitation", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      const invitee = await signIn("invitee");
      // What an OAuth sign-up whose provider email came back unverified looks like.
      // Left to its own inference Better Auth would refuse the accept outright, and
      // with password sign-in disabled there would be no way to verify.
      await testApp.database
        .update(schema.users)
        .set({ emailVerified: false })
        .where(eq(schema.users.id, invitee.userId));

      const invitation = await auth.api.createInvitation({
        body: { email: invitee.email, role: "member", organizationId: org.id },
        headers: owner.headers,
      });
      await auth.api.acceptInvitation({
        body: { invitationId: invitation.id },
        headers: invitee.headers,
      });

      const [membership] = await testApp.database
        .select({ role: organizationMembers.role })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, org.id),
            eq(organizationMembers.userId, invitee.userId),
          ),
        );
      expect(membership.role).toBe("member");
    });

    it("refuses an admin inviting somebody as owner", async () => {
      const { admin, org } = await orgWithAdmin();

      await expect(
        auth.api.createInvitation({
          body: { email: "successor@example.com", role: "owner", organizationId: org.id },
          headers: admin.headers,
        }),
      ).rejects.toThrow(NOT_ALLOWED_TO_INVITE_WITH_ROLE);

      expect(await invitationsOf(org.id)).toEqual([]);
    });

    /**
     * The other half of that bound, and the half nothing else pins any more: joining an
     * organization is always an invitation now, so "an admin may hand out member and
     * admin, only an owner may hand out owner" rests entirely on this endpoint.
     */
    it.each(["member", "admin"] as const)("lets an admin invite somebody as %s", async (role) => {
      const { admin, org } = await orgWithAdmin();

      const invitation = await auth.api.createInvitation({
        body: { email: `recruit-${role}@example.com`, role, organizationId: org.id },
        headers: admin.headers,
      });

      expect(invitation).toMatchObject({ role, status: "pending" });
    });

    it.each([...PADDED_OWNER_ROLES, "member, owner", ["member", " owner"]].map((role) => [role]))(
      "refuses an admin inviting somebody with the owner role %j",
      async (role) => {
        const { admin, org } = await orgWithAdmin();

        const refusal = await refusalOf(
          auth.api.createInvitation({
            body: {
              email: "successor@example.com",
              role: asRole<"member">(role),
              organizationId: org.id,
            },
            headers: admin.headers,
          }),
        );

        expect(refusal.statusCode).toBe(403);
        expect(refusal.body?.code).toBe("YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE");
        expect(refusal.body?.message).toBe("You are not allowed to invite a user with this role");
        expect(await invitationsOf(org.id)).toEqual([]);
      },
    );

    it.each(MULTIPLE_ROLES)("refuses an invitation with multiple roles %j", async (role) => {
      const { admin, org } = await orgWithAdmin();

      await expect(
        auth.api.createInvitation({
          body: {
            email: "newcomer@example.com",
            role: asRole<"member">(role),
            organizationId: org.id,
          },
          headers: admin.headers,
        }),
      ).rejects.toThrow(NOT_A_CANONICAL_ROLE);

      expect(await invitationsOf(org.id)).toEqual([]);
    });

    it.each([" Owner ", "unknown"])(
      "refuses an invitation with an unknown role %j",
      async (role) => {
        const { admin, org } = await orgWithAdmin();

        const refusal = await refusalOf(
          auth.api.createInvitation({
            body: {
              email: "newcomer@example.com",
              role: asRole<"member">(role),
              organizationId: org.id,
            },
            headers: admin.headers,
          }),
        );

        expect(refusal.statusCode).toBe(400);
        expect(refusal.body?.message).toContain(role.trim());
        expect(await invitationsOf(org.id)).toEqual([]);
      },
    );

    it.each(["member", " member "])(
      "stores one canonical invitation role from %j",
      async (role) => {
        const { admin, org } = await orgWithAdmin();

        const invitation = await auth.api.createInvitation({
          body: {
            email: "newcomer@example.com",
            role: asRole<"member">(role),
            organizationId: org.id,
          },
          headers: admin.headers,
        });

        expect(await invitationsOf(org.id)).toEqual([
          { id: invitation.id, role: "member", status: "pending" },
        ]);
      },
    );

    it.each(PADDED_OWNER_ROLES)(
      "stores a canonical role when adding a member with %j",
      async (role) => {
        const { org } = await orgWithAdmin();
        const newcomer = await signIn("newcomer");

        const added = await auth.api.addMember({
          body: { userId: newcomer.userId, organizationId: org.id, role: asRole<"member">(role) },
        });

        const [stored] = await testApp.database
          .select({ role: organizationMembers.role })
          .from(organizationMembers)
          .where(eq(organizationMembers.id, added.id));
        expect(stored.role).toBe("owner");
      },
    );

    it.each<[string | string[]]>([
      ...MULTIPLE_ROLES.map((role): [string] => [role]),
      ["member, owner"],
      [["member", " owner"]],
      ["unknown"],
      [" Owner "],
    ])("refuses to add a member with the non-canonical role %j", async (role) => {
      const { org } = await orgWithAdmin();
      const newcomer = await signIn("newcomer");

      await expect(
        auth.api.addMember({
          body: {
            userId: newcomer.userId,
            organizationId: org.id,
            role: asRole<"member">(role),
          },
        }),
      ).rejects.toThrow(NOT_A_CANONICAL_ROLE);

      expect(
        await testApp.database
          .select({ userId: organizationMembers.userId })
          .from(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, org.id),
              eq(organizationMembers.userId, newcomer.userId),
            ),
          ),
      ).toEqual([]);
    });

    it.each([
      ...MULTIPLE_ROLES.map((role) => [role, NOT_A_CANONICAL_ROLE] as const),
      ["unknown", /ROLE_NOT_FOUND: unknown/],
      [" Owner ", /ROLE_NOT_FOUND: Owner/],
    ] as const)("refuses to re-role a member into %j", async (role, refusal) => {
      const { owner, org, adminMemberId } = await orgWithAdmin();

      await expect(
        auth.api.updateMemberRole({
          body: {
            memberId: adminMemberId,
            role: asRole<"member">(role),
            organizationId: org.id,
          },
          headers: owner.headers,
        }),
      ).rejects.toThrow(refusal);

      const [stored] = await testApp.database
        .select({ role: organizationMembers.role })
        .from(organizationMembers)
        .where(eq(organizationMembers.id, adminMemberId));
      expect(stored.role).toBe("admin");
    });

    it("refuses to let an admin promote themselves to owner with a padded role", async () => {
      const { admin, org, adminMemberId } = await orgWithAdmin();

      await expect(
        auth.api.updateMemberRole({
          body: {
            memberId: adminMemberId,
            role: asRole<"member">(" owner "),
            organizationId: org.id,
          },
          headers: admin.headers,
        }),
      ).rejects.toThrow(NOT_ALLOWED_TO_UPDATE_MEMBER);

      const [stored] = await testApp.database
        .select({ role: organizationMembers.role })
        .from(organizationMembers)
        .where(eq(organizationMembers.id, adminMemberId));
      expect(stored.role).toBe("admin");
    });

    it.each(["member", " member "])(
      "stores one canonical member role when updating with %j",
      async (role) => {
        const { owner, org, adminMemberId } = await orgWithAdmin();

        await auth.api.updateMemberRole({
          body: { memberId: adminMemberId, role: asRole<"member">(role), organizationId: org.id },
          headers: owner.headers,
        });

        const [stored] = await testApp.database
          .select({ role: organizationMembers.role })
          .from(organizationMembers)
          .where(eq(organizationMembers.id, adminMemberId));
        expect(stored.role).toBe("member");
      },
    );

    /**
     * The two halves of the invitation: who is told, and who sends the email. Both
     * turn on one predicate — does a `users` row exist for this address — applied in
     * `packages/auth` and again in the backend hook, which cannot share code. Driven
     * through the real endpoint because that is the only thing that can show the two
     * halves agreeing, and that the hook sees what the plan says it sees.
     */
    describe("telling an invitee who already has an account", () => {
      let sendInvitation: MockInstance<EmailAdapter["sendOrganizationInvitationNotification"]>;

      beforeEach(() => {
        sendInvitation = vi
          .spyOn(testApp.module.get(EmailAdapter), "sendOrganizationInvitationNotification")
          .mockResolvedValue(success(undefined));

        returnedToHook.length = 0;
        organizationHook = hookFromModule();
      });

      afterEach(() => {
        organizationHook = null;
      });

      const rowsFor = (userId: string) =>
        testApp.database.select().from(notifications).where(eq(notifications.recipientId, userId));

      const deliveriesFor = (userId: string) => queuedDeliveriesFor(testApp.database, userId);

      /**
       * A signed-in invitee with an activated profile. `signIn` goes through Better
       * Auth, which writes no `profiles` row, and dispatch reads addresses through
       * the anonymizing projection — so without one there is a bell row and no email.
       */
      async function activatedInvitee() {
        const invitee = await signIn("invitee");
        await testApp.database.insert(schema.profiles).values({
          userId: invitee.userId,
          firstName: "Iris",
          lastName: "Invitee",
          activated: true,
        });
        return invitee;
      }

      it("hands the hook the invitation row, and writes the invitee one notification", async () => {
        const { owner, org } = await orgWithAdmin();
        const invitee = await signIn("invitee");

        const invitation = await auth.api.createInvitation({
          body: { email: invitee.email, role: "admin", organizationId: org.id },
          headers: owner.headers,
        });

        // The shape the hook narrows on, straight off the live endpoint.
        expect(returnedToHook).toEqual([
          expect.objectContaining({
            id: invitation.id,
            email: invitee.email.toLowerCase(),
            role: "admin",
            organizationId: org.id,
            inviterId: owner.userId,
            status: "pending",
          }),
        ]);
        expect(await rowsFor(invitee.userId)).toMatchObject([
          {
            type: "organization_invitation_received",
            actorId: owner.userId,
            resourceType: "organization",
            resourceId: org.id,
            params: { organizationName: "Photosynthesis Lab", role: "admin" },
            dedupeKey: `organization_invitation_received:${invitation.id}`,
          },
        ]);
      });

      it("queues the account holder's email from the backend, once", async () => {
        const { owner, org } = await orgWithAdmin();
        const invitee = await activatedInvitee();

        await auth.api.createInvitation({
          body: { email: invitee.email, role: "member", organizationId: org.id },
          headers: owner.headers,
        });

        expect(await deliveriesFor(invitee.userId)).toMatchObject([
          { type: "organization_invitation_received", channel: "email", status: "pending" },
        ]);
        // Nothing leaves the invite request itself; the worker sends from that row.
        expect(sendInvitation).not.toHaveBeenCalled();
      });

      it("tells nobody and emails nobody when the address has no account", async () => {
        const { owner, org } = await orgWithAdmin();
        const stranger = `nobody-${crypto.randomUUID()}@example.com`;

        await auth.api.createInvitation({
          body: { email: stranger, role: "member", organizationId: org.id },
          headers: owner.headers,
        });

        // Better Auth emailed them inside the endpoint; there is no account to
        // address a row or a dispatch email to.
        expect(sendInvitation).not.toHaveBeenCalled();
        expect(await testApp.database.select().from(notifications)).toEqual([]);
        expect(await deliveriesFor(owner.userId)).toEqual([]);
      });

      /**
       * The two halves of the split cannot share code — `packages/auth` runs outside
       * Nest — so what has to hold is that they answer alike. Checked here against
       * the real table, with a mixed-case account to pin the `lower()` on both: the
       * hook found this invitee, so `sendInvitationEmail` must have stood down, and
       * it did not find the stranger, so Better Auth must have sent theirs.
       */
      it("agrees with the predicate packages/auth splits the email on", async () => {
        const { owner, org } = await orgWithAdmin();
        const invitee = await activatedInvitee();
        await testApp.database
          .update(schema.users)
          .set({ email: invitee.email.toUpperCase() })
          .where(eq(schema.users.id, invitee.userId));
        const stranger = `nobody-${crypto.randomUUID()}@example.com`;

        await auth.api.createInvitation({
          body: { email: invitee.email, role: "member", organizationId: org.id },
          headers: owner.headers,
        });

        // Better Auth lowercases the invitation address; the account is upper case.
        expect(await rowsFor(invitee.userId)).toHaveLength(1);
        expect(await hasAccountForEmail(invitee.email)).toBe(true);
        expect(await hasAccountForEmail(stranger)).toBe(false);
      });

      it("hands the hook an APIError when the invite is refused, and writes nothing", async () => {
        const { owner, org } = await orgWithAdmin();
        const invitee = await signIn("invitee");
        await auth.api.createInvitation({
          body: { email: invitee.email, role: "member", organizationId: org.id },
          headers: owner.headers,
        });
        returnedToHook.length = 0;
        const before = await rowsFor(invitee.userId);

        // The product has no resend path, so a second invite to a pending address is
        // Better Auth's refusal — which still reaches the after-hook.
        await expect(
          auth.api.createInvitation({
            body: { email: invitee.email, role: "member", organizationId: org.id },
            headers: owner.headers,
          }),
        ).rejects.toThrow(/already invited/i);

        expect(returnedToHook).toHaveLength(1);
        expect(returnedToHook[0]).toBeInstanceOf(APIError);
        expect(await rowsFor(invitee.userId)).toEqual(before);
      });

      it("writes one row when the same invitation reaches the hook twice", async () => {
        const { owner, org } = await orgWithAdmin();
        const invitee = await activatedInvitee();

        await auth.api.createInvitation({
          body: { email: invitee.email, role: "member", organizationId: org.id },
          headers: owner.headers,
        });
        // What the sign-in catch-up will do for an invitation hook 1 already told
        // them about: the invitation id is the dedupe key on both sides.
        await organizationHook?.notifyInvitee({
          context: { returned: returnedToHook[0] },
        } as unknown as AuthHookContext);

        expect(await rowsFor(invitee.userId)).toHaveLength(1);
        expect(await deliveriesFor(invitee.userId)).toHaveLength(1);
      });

      it("writes a second row after a cancel and a fresh invite", async () => {
        const { owner, org } = await orgWithAdmin();
        const invitee = await signIn("invitee");

        const first = await auth.api.createInvitation({
          body: { email: invitee.email, role: "member", organizationId: org.id },
          headers: owner.headers,
        });
        await auth.api.cancelInvitation({
          body: { invitationId: first.id },
          headers: owner.headers,
        });
        await auth.api.createInvitation({
          body: { email: invitee.email, role: "member", organizationId: org.id },
          headers: owner.headers,
        });

        // A new invitation is a new id, so it is a new row — the product's only
        // repeat path, since nothing ever passes `resend`.
        expect(await rowsFor(invitee.userId)).toHaveLength(2);
      });
    });
  });

  /**
   * Who hears about an accepted invitation, a role change and a removal, driven through
   * the real endpoints so the hooks see exactly what Better Auth hands them.
   */
  describe("telling members about membership changes", () => {
    beforeEach(() => {
      returnedToHook.length = 0;
      organizationHook = hookFromModule();
    });

    afterEach(() => {
      organizationHook = null;
    });

    const rowsFor = (userId: string, type: string) =>
      testApp.database
        .select()
        .from(notifications)
        .where(and(eq(notifications.recipientId, userId), eq(notifications.type, type)));

    const deliveriesFor = (userId: string) => queuedDeliveriesFor(testApp.database, userId);

    /** Dispatch reads addresses through activated profiles, which `signIn` does not write. */
    const activate = (userId: string) =>
      testApp.database
        .insert(schema.profiles)
        .values({ userId, firstName: "Test", lastName: "Person", activated: true });

    it("tells the inviter, and no other admin, when the invitee accepts", async () => {
      const { owner, admin, org } = await orgWithAdmin();
      const invitee = await signIn("invitee");
      const invitation = await auth.api.createInvitation({
        body: { email: invitee.email, role: "member", organizationId: org.id },
        headers: admin.headers,
      });
      returnedToHook.length = 0;

      await auth.api.acceptInvitation({
        body: { invitationId: invitation.id },
        headers: invitee.headers,
      });

      expect(returnedToHook).toMatchObject([
        {
          invitation: { inviterId: admin.userId, organizationId: org.id },
          member: { userId: invitee.userId },
        },
      ]);
      expect(await rowsFor(admin.userId, "organization_invitation_accepted")).toMatchObject([
        {
          actorId: invitee.userId,
          resourceType: "organization",
          resourceId: org.id,
          params: { organizationName: "Photosynthesis Lab" },
        },
      ]);
      expect(await rowsFor(owner.userId, "organization_invitation_accepted")).toEqual([]);
      expect(await deliveriesFor(admin.userId)).toEqual([]);
    });

    it("tells nobody when somebody else tries to accept the invitation", async () => {
      const { owner, org } = await orgWithAdmin();
      const invitee = await signIn("invitee");
      const stranger = await signIn("stranger");
      const invitation = await auth.api.createInvitation({
        body: { email: invitee.email, role: "member", organizationId: org.id },
        headers: owner.headers,
      });
      returnedToHook.length = 0;

      await expect(
        auth.api.acceptInvitation({
          body: { invitationId: invitation.id },
          headers: stranger.headers,
        }),
      ).rejects.toThrow(/not the recipient/i);

      expect(returnedToHook).toHaveLength(1);
      expect(returnedToHook[0]).toBeInstanceOf(APIError);
      expect(await rowsFor(owner.userId, "organization_invitation_accepted")).toEqual([]);
    });

    it("tells a re-roled member their new role, and queues their email", async () => {
      const { owner, admin, org, adminMemberId } = await orgWithAdmin();
      await activate(admin.userId);

      await auth.api.updateMemberRole({
        body: { memberId: adminMemberId, role: "member", organizationId: org.id },
        headers: owner.headers,
      });

      expect(await rowsFor(admin.userId, "organization_role_changed")).toMatchObject([
        {
          actorId: owner.userId,
          resourceType: "organization",
          resourceId: org.id,
          params: { organizationName: "Photosynthesis Lab", role: "member" },
        },
      ]);
      expect(await deliveriesFor(admin.userId)).toMatchObject([
        { type: "organization_role_changed", channel: "email", status: "pending" },
      ]);
    });

    it("tells nobody when an admin's update of an owner is refused", async () => {
      const { owner, admin, org, ownerMemberId } = await orgWithAdmin();

      await expect(
        auth.api.updateMemberRole({
          body: { memberId: ownerMemberId, role: "member", organizationId: org.id },
          headers: admin.headers,
        }),
      ).rejects.toThrow(NOT_ALLOWED_TO_UPDATE_MEMBER);

      expect(returnedToHook).toHaveLength(1);
      expect(returnedToHook[0]).toBeInstanceOf(APIError);
      expect(await rowsFor(owner.userId, "organization_role_changed")).toEqual([]);
    });

    it("tells nobody when an owner changes their own role", async () => {
      const { owner, org, adminMemberId, ownerMemberId } = await orgWithAdmin();
      // A second owner first, so stepping down is allowed rather than refused.
      await auth.api.updateMemberRole({
        body: { memberId: adminMemberId, role: "owner", organizationId: org.id },
        headers: owner.headers,
      });
      returnedToHook.length = 0;

      await auth.api.updateMemberRole({
        body: { memberId: ownerMemberId, role: "admin", organizationId: org.id },
        headers: owner.headers,
      });

      expect(returnedToHook).toEqual([
        expect.objectContaining({ userId: owner.userId, role: "admin" }),
      ]);
      expect(await rowsFor(owner.userId, "organization_role_changed")).toEqual([]);
    });

    it("tells a removed member, with their email queued", async () => {
      const { owner, admin, org, adminMemberId } = await orgWithAdmin();
      await activate(admin.userId);

      await auth.api.removeMember({
        body: { memberIdOrEmail: adminMemberId, organizationId: org.id },
        headers: owner.headers,
      });

      expect(await rowsFor(admin.userId, "organization_membership_removed")).toMatchObject([
        {
          actorId: owner.userId,
          resourceType: "organization",
          resourceId: org.id,
          params: { organizationName: "Photosynthesis Lab" },
        },
      ]);
      expect(await deliveriesFor(admin.userId)).toMatchObject([
        { type: "organization_membership_removed", channel: "email", status: "pending" },
      ]);
    });

    it("tells nobody when removing the last owner is refused", async () => {
      const { owner, org, ownerMemberId } = await orgWithAdmin();

      await expect(
        auth.api.removeMember({
          body: { memberIdOrEmail: ownerMemberId, organizationId: org.id },
          headers: owner.headers,
        }),
      ).rejects.toThrow(ONLY_OWNER);

      expect(returnedToHook).toHaveLength(1);
      expect(returnedToHook[0]).toBeInstanceOf(APIError);
      expect(await rowsFor(owner.userId, "organization_membership_removed")).toEqual([]);
    });

    it("tells nobody when a member removes themselves", async () => {
      const { admin, org, adminMemberId } = await orgWithAdmin();

      await auth.api.removeMember({
        body: { memberIdOrEmail: adminMemberId, organizationId: org.id },
        headers: admin.headers,
      });

      expect(returnedToHook).toMatchObject([{ member: { userId: admin.userId } }]);
      expect(await rowsFor(admin.userId, "organization_membership_removed")).toEqual([]);
    });
  });

  /**
   * `get-full-organization` joins the same invitation rows into its payload and gates
   * only on membership, so on its own it hands a plain member exactly what
   * `list-invitations` withholds — and refuses a stranger differently depending on
   * whether the organization exists, which makes the route an existence oracle over
   * both ids and slugs.
   */
  describe("reading the full organization", () => {
    const NOT_A_MEMBER = /only an organization's members can read it/i;

    it("withholds the invitations from a plain member", async () => {
      const { member, org } = await orgWithPlainMember();

      const full = await auth.api.getFullOrganization({
        query: { organizationId: org.id },
        headers: member.headers,
      });

      // The organization itself stays readable; only the invitee list is withheld.
      expect(full).toMatchObject({ id: org.id });
      expect(full?.members).toHaveLength(3);
      expect(full).not.toHaveProperty("invitations");
    });

    it.each(["owner", "admin"] as const)("still hands an %s the invitations", async (role) => {
      const context = await orgWithPlainMember();
      const caller = role === "owner" ? context.owner : context.admin;

      const full = await auth.api.getFullOrganization({
        query: { organizationId: context.org.id },
        headers: caller.headers,
      });

      expect(full?.invitations).toEqual([
        expect.objectContaining({ id: context.invitation.id, email: "invitee@example.com" }),
      ]);
    });

    it("refuses a stranger an id that exists exactly as one that does not", async () => {
      const { org } = await orgWithPlainMember();
      const stranger = await signIn("stranger");

      const existing = await refusalOf(
        auth.api.getFullOrganization({
          query: { organizationId: org.id },
          headers: stranger.headers,
        }),
      );
      const fabricated = await refusalOf(
        auth.api.getFullOrganization({
          query: { organizationId: crypto.randomUUID() },
          headers: stranger.headers,
        }),
      );

      // Identical down to the status: any difference would answer whether the id
      // names an organization. Better Auth alone says 403 for one and 400 for the other.
      expect(fabricated).toEqual(existing);
      expect(existing.body?.message).toMatch(NOT_A_MEMBER);
    });

    it("refuses a stranger a slug that exists exactly as one that does not", async () => {
      const { org } = await orgWithPlainMember();
      const stranger = await signIn("stranger");

      const existing = await refusalOf(
        auth.api.getFullOrganization({
          query: { organizationSlug: org.slug },
          headers: stranger.headers,
        }),
      );
      const fabricated = await refusalOf(
        auth.api.getFullOrganization({
          query: { organizationSlug: uniqueSlug("nowhere") },
          headers: stranger.headers,
        }),
      );

      expect(fabricated).toEqual(existing);
      expect(existing.body?.message).toMatch(NOT_A_MEMBER);
    });

    /**
     * Better Auth reads the slug ahead of the id, so a member of one organization
     * pairing their own id with somebody else's slug would otherwise probe with a
     * membership the gate had already accepted.
     */
    it("refuses a member probing another organization's slug behind their own id", async () => {
      const { member, org } = await orgWithPlainMember();
      const other = await createOrganization(await signIn("outsider"));

      const existing = await refusalOf(
        auth.api.getFullOrganization({
          query: { organizationId: org.id, organizationSlug: other.slug },
          headers: member.headers,
        }),
      );
      const fabricated = await refusalOf(
        auth.api.getFullOrganization({
          query: { organizationId: org.id, organizationSlug: uniqueSlug("nowhere") },
          headers: member.headers,
        }),
      );

      expect(fabricated).toEqual(existing);
      expect(existing.body?.message).toMatch(NOT_A_MEMBER);
    });

    /**
     * The same empty-string fallback `list-invitations` has. `/organization/set-active`
     * lets a member point their session at an organization; removing them afterwards
     * does not clear it (Better Auth only clears the active organization when the
     * caller removes *themselves*), so an empty `?organizationId=` still resolves to
     * it. A gate that read `""` as "nothing named at all" would step aside and let
     * Better Auth answer — and Better Auth tells a non-member and a missing
     * organization apart, which is the existence oracle this gate exists to close.
     */
    it("refuses a removed member an empty organizationId exactly as an id that does not exist", async () => {
      const { owner, member, org } = await orgWithPlainMember();
      const active = await auth.api.setActiveOrganization({
        body: { organizationId: org.id },
        headers: member.headers,
      });
      expect(active).toMatchObject({ id: org.id });
      await auth.api.removeMember({
        body: { memberIdOrEmail: member.email, organizationId: org.id },
        headers: owner.headers,
      });

      const throughTheFallback = await refusalOf(
        auth.api.getFullOrganization({ query: { organizationId: "" }, headers: member.headers }),
      );
      const fabricated = await refusalOf(
        auth.api.getFullOrganization({
          query: { organizationId: crypto.randomUUID() },
          headers: member.headers,
        }),
      );

      expect(throughTheFallback).toEqual(fabricated);
      expect(throughTheFallback.body?.message).toMatch(NOT_A_MEMBER);
    });
  });

  describe("last-owner protection", () => {
    it("refuses to remove the only owner", async () => {
      const { owner, org } = await orgWithAdmin();

      await expect(
        auth.api.removeMember({
          body: { memberIdOrEmail: owner.email, organizationId: org.id },
          headers: owner.headers,
        }),
      ).rejects.toThrow(ONLY_OWNER);
    });

    it("refuses to let the only owner demote themselves", async () => {
      const { owner, org, ownerMemberId } = await orgWithAdmin();

      await expect(
        auth.api.updateMemberRole({
          body: { memberId: ownerMemberId, role: "member", organizationId: org.id },
          headers: owner.headers,
        }),
      ).rejects.toThrow(WITHOUT_AN_OWNER);
    });

    it("refuses to let the only owner leave", async () => {
      const { owner, org } = await orgWithAdmin();

      await expect(
        auth.api.leaveOrganization({
          body: { organizationId: org.id },
          headers: owner.headers,
        }),
      ).rejects.toThrow(ONLY_OWNER);
    });

    it("refuses to let an admin re-role the owner", async () => {
      const { admin, org, ownerMemberId } = await orgWithAdmin();

      await expect(
        auth.api.updateMemberRole({
          body: { memberId: ownerMemberId, role: "member", organizationId: org.id },
          headers: admin.headers,
        }),
      ).rejects.toThrow(NOT_ALLOWED_TO_UPDATE_MEMBER);
    });

    it("lets an admin leave", async () => {
      const { admin, org } = await orgWithAdmin();

      await auth.api.leaveOrganization({
        body: { organizationId: org.id },
        headers: admin.headers,
      });

      expect(
        await testApp.database
          .select({ userId: organizationMembers.userId })
          .from(organizationMembers)
          .where(
            and(
              eq(organizationMembers.organizationId, org.id),
              eq(organizationMembers.userId, admin.userId),
            ),
          ),
      ).toEqual([]);
    });
  });
  describe("the profile display flag on memberships Better Auth writes", () => {
    const flagOf = async (organizationId: string, userId: string) => {
      const [row] = await testApp.database
        .select({ showOnProfile: organizationMembers.showOnProfile })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, organizationId),
            eq(organizationMembers.userId, userId),
          ),
        );
      return row.showOnProfile;
    };

    it("starts off for the creator, an added member and an accepted invitation", async () => {
      const { owner, admin, org } = await orgWithAdmin();
      const invitee = await signIn("invitee");
      const invitation = await auth.api.createInvitation({
        body: { email: invitee.email, role: "member", organizationId: org.id },
        headers: owner.headers,
      });
      await auth.api.acceptInvitation({
        body: { invitationId: invitation.id },
        headers: invitee.headers,
      });

      expect(await flagOf(org.id, owner.userId)).toBe(false);
      expect(await flagOf(org.id, admin.userId)).toBe(false);
      expect(await flagOf(org.id, invitee.userId)).toBe(false);
    });

    it("starts off for a provisioned personal workspace", async () => {
      const person = await signIn("person");

      const organizationId = await ensurePersonalOrganization(testApp.database, {
        id: person.userId,
      });

      expect(await flagOf(organizationId, person.userId)).toBe(false);
    });
  });

  describe("other people's addresses", () => {
    const leaks = (value: unknown, ...emails: string[]) =>
      emails.filter((email) => JSON.stringify(value).toLowerCase().includes(email.toLowerCase()));

    it("are withheld from every member row a plain member lists", async () => {
      const { owner, admin, member, org } = await orgWithPlainMember();

      const listed = await auth.api.listMembers({
        query: { organizationId: org.id },
        headers: member.headers,
      });

      const emails = Object.fromEntries(listed.members.map((row) => [row.userId, row.user.email]));
      expect(emails).toEqual({
        [owner.userId]: null,
        [admin.userId]: null,
        [member.userId]: member.email,
      });
      expect(leaks(listed, owner.email, admin.email)).toEqual([]);
    });

    it("are withheld from an owner too, whose addresses come from the backend roster", async () => {
      const { owner, admin, member, org } = await orgWithPlainMember();

      const listed = await auth.api.listMembers({
        query: { organizationId: org.id },
        headers: owner.headers,
      });

      expect(leaks(listed, admin.email, member.email)).toEqual([]);
      expect(listed.members.find((row) => row.userId === owner.userId)?.user.email).toBe(
        owner.email,
      );
    });

    it("are withheld from the full organization's members", async () => {
      const { owner, admin, member, org } = await orgWithPlainMember();

      const full = await auth.api.getFullOrganization({
        query: { organizationId: org.id },
        headers: member.headers,
      });

      expect(full?.members).toHaveLength(3);
      expect(leaks(full, owner.email, admin.email)).toEqual([]);
    });

    it("leave the caller's own active membership alone", async () => {
      const { owner, admin, member, org } = await orgWithPlainMember();
      await auth.api.setActiveOrganization({
        body: { organizationId: org.id },
        headers: member.headers,
      });

      const active = await auth.api.getActiveMember({ headers: member.headers });

      expect(active.user.email).toBe(member.email);
      expect(leaks(active, owner.email, admin.email)).toEqual([]);
    });

    it("are withheld from what re-roling and removing a member answer", async () => {
      const { owner, member, org } = await orgWithPlainMember();
      const [memberRow] = await testApp.database
        .select({ id: organizationMembers.id })
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.organizationId, org.id),
            eq(organizationMembers.userId, member.userId),
          ),
        );

      const updated = await auth.api.updateMemberRole({
        body: { memberId: memberRow.id, role: "admin", organizationId: org.id },
        headers: owner.headers,
      });
      const removed = await auth.api.removeMember({
        body: { memberIdOrEmail: memberRow.id, organizationId: org.id },
        headers: owner.headers,
      });

      expect(leaks(updated, member.email)).toEqual([]);
      expect(leaks(removed, member.email)).toEqual([]);
    });

    it("keep the inviter's address from the invitee, before and after accepting", async () => {
      const owner = await signIn("owner");
      const org = await createOrganization(owner);
      const invitee = await signIn("invitee");
      const invitation = await auth.api.createInvitation({
        body: { email: invitee.email, role: "member", organizationId: org.id },
        headers: owner.headers,
      });

      const seen = await auth.api.getInvitation({
        query: { id: invitation.id },
        headers: invitee.headers,
      });
      const accepted = await auth.api.acceptInvitation({
        body: { invitationId: invitation.id },
        headers: invitee.headers,
      });

      expect(seen).toMatchObject({ id: invitation.id, inviterEmail: null });
      expect(leaks(seen, owner.email)).toEqual([]);
      expect(leaks(accepted, owner.email)).toEqual([]);
    });
  });

  describe("an invitation its invitee moved to a new address", () => {
    const leaks = (value: unknown, email: string) =>
      JSON.stringify(value).toLowerCase().includes(email.toLowerCase());

    /** Invited at an address the invitee has since changed to the one they signed in with. */
    async function movedInvitation() {
      const context = await orgWithPlainMember();
      const invitee = await signIn("invitee");
      const sentTo = `former-${crypto.randomUUID()}@example.com`;
      const invitation = await auth.api.createInvitation({
        body: { email: sentTo, role: "member", organizationId: context.org.id },
        headers: context.owner.headers,
      });
      const moved = await testApp.module
        .get(UserRepository)
        .moveInvitations(invitee.userId, sentTo, invitee.email);
      expect(moved.isSuccess() && moved.value).toEqual({ held: true, moved: 1, retired: 0 });
      return { ...context, invitee, sentTo, invitation };
    }

    it("shows a manager the address it was sent to in the list and the full organization", async () => {
      const { owner, admin, org, invitee, sentTo, invitation } = await movedInvitation();

      for (const manager of [owner, admin]) {
        const listed = await auth.api.listInvitations({
          query: { organizationId: org.id },
          headers: manager.headers,
        });
        const full = await auth.api.getFullOrganization({
          query: { organizationId: org.id },
          headers: manager.headers,
        });

        expect(listed).toContainEqual(
          expect.objectContaining({ id: invitation.id, email: sentTo }),
        );
        expect(full?.invitations).toContainEqual(
          expect.objectContaining({ id: invitation.id, email: sentTo }),
        );
        expect(leaks(listed, invitee.email)).toBe(false);
        expect(leaks(full, invitee.email)).toBe(false);
        expect(JSON.stringify([listed, full])).not.toContain("invitedEmail");
      }
    });

    it("keeps showing the address it was sent to once the invitee rejects it", async () => {
      const { owner, org, invitee, sentTo, invitation } = await movedInvitation();

      const rejected = await auth.api.rejectInvitation({
        body: { invitationId: invitation.id },
        headers: invitee.headers,
      });
      const listed = await auth.api.listInvitations({
        query: { organizationId: org.id },
        headers: owner.headers,
      });

      expect(rejected.invitation).toMatchObject({ status: "rejected", email: invitee.email });
      expect(listed).toContainEqual(
        expect.objectContaining({ id: invitation.id, email: sentTo, status: "rejected" }),
      );
      expect(leaks(listed, invitee.email)).toBe(false);
    });

    it("answers a manager's cancel and re-send with the address it was sent to", async () => {
      const { owner, org, invitee, sentTo, invitation } = await movedInvitation();

      const resent = await auth.api.createInvitation({
        body: { email: invitee.email, role: "member", organizationId: org.id, resend: true },
        headers: owner.headers,
      });
      const canceled = await auth.api.cancelInvitation({
        body: { invitationId: invitation.id },
        headers: owner.headers,
      });

      expect(resent).toMatchObject({ id: invitation.id, email: sentTo });
      expect(canceled).toMatchObject({ id: invitation.id, email: sentTo, status: "canceled" });
      expect(leaks([resent, canceled], invitee.email)).toBe(false);
    });

    it("refuses a manager a second invitation to the new address", async () => {
      const { owner, org, invitee } = await movedInvitation();

      await expect(
        auth.api.createInvitation({
          body: { email: invitee.email, role: "member", organizationId: org.id },
          headers: owner.headers,
        }),
      ).rejects.toThrow(/already invited/i);
    });

    it("lets the invitee find and accept it under their new address", async () => {
      const { org, invitee, invitation } = await movedInvitation();

      const mine = await auth.api.listUserInvitations({ headers: invitee.headers });
      const accepted = await auth.api.acceptInvitation({
        body: { invitationId: invitation.id },
        headers: invitee.headers,
      });

      expect(mine).toContainEqual(
        expect.objectContaining({ id: invitation.id, email: invitee.email }),
      );
      expect(accepted.invitation).toMatchObject({ status: "accepted", email: invitee.email });
      expect(accepted.member).toMatchObject({ organizationId: org.id, userId: invitee.userId });
    });

    it("still refuses a plain member the list", async () => {
      const { member, org } = await movedInvitation();

      await expect(
        auth.api.listInvitations({ query: { organizationId: org.id }, headers: member.headers }),
      ).rejects.toThrow(/owners and admins can see its pending invitations/i);
    });
  });
});
