import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import z from "zod";

import type { SharingResourceType } from "@repo/api/domains/sharing/sharing.schema";
import type { UserProfileResponse } from "@repo/api/domains/user/user.schema";
import type { SignInMethods } from "@repo/auth/sign-in-methods";
import { profiles, users } from "@repo/database";

import type { ExperimentDto } from "../../../experiments/core/models/experiment.model";

// Create schemas for database operations
export const createUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
  termsAcceptedAt: true,
  termsVersion: true,
});
export const updateUserSchema = createInsertSchema(users).partial().omit({
  id: true,
  createdAt: true,
  termsAcceptedAt: true,
  termsVersion: true,
});
export const selectUserSchema = createSelectSchema(users).omit({
  termsAcceptedAt: true,
  termsVersion: true,
});
export const createUserProfileSchema = createInsertSchema(profiles)
  .omit({
    id: true,
    userId: true,
    createdAt: true,
    whatsNewLastSeenAt: true,
    // Written only by an ORCID import or a ROR pick, through the save's trusted parameter.
    affiliationRor: true,
    orcidImportedAt: true,
  })
  .extend({
    // Required only when the profile row is created; the repository enforces that.
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    avatarUrl: z.string().nullable().optional(),
    links: z.array(z.object({ label: z.string(), url: z.string() })).optional(),
    researchInterests: z.array(z.string()).optional(),
    // The lists an edit started from; checked against the stored lists, never written.
    expectedLinks: z.array(z.object({ label: z.string(), url: z.string() })).optional(),
    expectedResearchInterests: z.array(z.string()).optional(),
  });
export const selectUserProfileSchema = createSelectSchema(profiles)
  .omit({
    id: true,
    whatsNewLastSeenAt: true,
    position: true,
    affiliation: true,
    affiliationRor: true,
    country: true,
    links: true,
    researchInterests: true,
    orcidImportedAt: true,
  })
  .extend({
    email: z.string().email().nullable(),
  });
export const userProfileMetadataSchema = createSelectSchema(profiles).pick({
  userId: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
});

// Define the types
export type CreateUserDto = z.infer<typeof createUserSchema>;
export type UpdateUserDto = z.infer<typeof updateUserSchema>;
export type UserDto = z.infer<typeof selectUserSchema>;
export type CreateUserProfileDto = z.infer<typeof createUserProfileSchema>;
export type UserProfileDto = z.infer<typeof selectUserProfileSchema>;
export type UserSearchResultDto = UserProfileDto & { matchedEmail: boolean };
// Kept off UserProfileDto so search rows and other people-shaped reads never carry them.
export type ProfileFieldsDto = Pick<
  UserProfileResponse,
  | "position"
  | "affiliation"
  | "affiliationRor"
  | "country"
  | "links"
  | "researchInterests"
  | "orcidImportedAt"
>;

/** The profile fields as an empty, deactivated or deleted profile holds them. */
export const EMPTY_PROFILE_FIELDS: Readonly<ProfileFieldsDto> = {
  position: null,
  affiliation: null,
  affiliationRor: null,
  country: null,
  links: [],
  researchInterests: [],
  orcidImportedAt: null,
};

/**
 * An ORCID import: the columns it writes that a profile save body cannot reach, and the iD of
 * the connection its record was read through.
 */
export interface OrcidImport {
  orcidId: string;
  orcidImportedAt: Date;
  affiliationRor?: string | null;
}

/**
 * A ROR pick: the identifier of the record the affiliation text was just read from, and the
 * affiliation and identifier stored when the pick started, which must still be stored.
 */
export interface RorPick {
  rorId: string;
  expectedAffiliation: string | null;
  expectedAffiliationRor: string | null;
}

/** A write whose values the backend read itself, which may set columns a save body cannot. */
export type TrustedProfileWrite = OrcidImport | RorPick;

export type UserProfileWithFieldsDto = UserProfileDto & ProfileFieldsDto;
// What the profile route returns: `orcidId` and the profile fields are filled only for the owner.
export type UserProfileViewDto = UserProfileWithFieldsDto & { orcidId: string | null };
export type UserProfileMetadata = z.infer<typeof userProfileMetadataSchema>;

// Define search parameters type
export interface SearchUsersParams {
  query: string;
  limit: number;
  offset: number;
}

// A resource for which the user is the last answerable person — i.e. a blocker for
// account deletion. Any shareable type can be one, devices included: every one of
// them is owned by an organization and can end up with a single living person able
// to administer it.
export interface SoleAdminResource {
  resourceType: SharingResourceType;
  id: string;
  name: string;
  // Only experiments carry a lifecycle status (the delete dialog badges it).
  status: ExperimentDto["status"] | null;
}

// A sole-admin resource enriched with the other grantees who could take over admin before deletion.
export interface DeletionBlocker extends SoleAdminResource {
  candidates: UserProfileMetadata[];
}

// A shared organization whose only living owner is this user, blocking deletion whether
// or not it owns anything. Never a personal organization.
export interface SoleOwnedOrganization {
  id: string;
  name: string;
  slug: string;
}

// The two shapes the delete dialog resolves differently: resources are handed to another
// admin, an organization needs a second owner promoted or the organization deleted.
export interface DeletionBlockers {
  resources: DeletionBlocker[];
  organizations: SoleOwnedOrganization[];
}

// An organization invitation still waiting for an address, carrying the organization name
// the notification copy needs. `role` is nullable in the schema, as Better Auth leaves it.
export interface PendingOrganizationInvitation {
  id: string;
  organizationId: string;
  inviterId: string;
  role: string | null;
  organizationName: string;
}

// A person's ways to sign in, with the passkey ids that `passkeyCount` counts so a guard
// can tell whether a passkey named in a request is theirs.
export interface UserSignInMethods extends SignInMethods {
  passkeyIds: string[];
}

/** What decides whether an API key still signs its owner in. */
export interface ApiKeyState {
  referenceId: string;
  enabled: boolean;
  expiresAt: Date | null;
}
