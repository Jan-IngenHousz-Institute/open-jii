import { z } from "zod";

import { zRorId } from "../../shared/ror-id.ts";
import { zExperimentStatus } from "../experiment/experiment.schema.ts";
import { zShareableRole, zSharingResourceType } from "../sharing/sharing.schema.ts";
import { COUNTRY_CODES } from "./country-codes.ts";
import { zPeopleSearchLimit, zPeopleSearchTerm } from "./people-search.schema.ts";
import { zTermsVersion } from "./terms-version.ts";

export const zUser = z.object({
  id: z.string().guid(),
  name: z.string().nullable(),
  // Stored value returned as-is; format-validating on output can 500 the endpoint.
  email: z.string().nullable(),
  emailVerified: z.boolean(),
  image: z.string().nullable(),
  createdAt: z.string().datetime(),
  registered: z.boolean(),
});

export const zUserList = z.array(zUser);

export const zSearchUsersQuery = z.object({
  query: zPeopleSearchTerm,
  limit: zPeopleSearchLimit,
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .optional()
    .default(0)
    .describe("Number of users to skip for pagination"),
});

export const zCreateUserResponse = z.object({
  id: z.string().guid(),
});

export const PROFILE_NAME_MIN_LENGTH = 2;
export const PROFILE_NAME_MAX_LENGTH = 100;
export const PROFILE_POSITION_MAX_LENGTH = 120;
export const PROFILE_AFFILIATION_MAX_LENGTH = 200;
export const PROFILE_LINK_LABEL_MAX_LENGTH = 40;
export const PROFILE_LINK_URL_MAX_LENGTH = 500;
export const PROFILE_LINKS_MAX = 5;
export const PROFILE_INTEREST_MAX_LENGTH = 40;
export const PROFILE_INTERESTS_MAX = 10;

const optionalProfileText = (maxLength: number) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .transform((value) => (value === "" ? null : value))
    .nullable();

export const zProfilePosition = optionalProfileText(PROFILE_POSITION_MAX_LENGTH);

export const zProfileAffiliation = optionalProfileText(PROFILE_AFFILIATION_MAX_LENGTH);

export const zProfileCountry = z.enum(COUNTRY_CODES).nullable();

export const zProfileLink = z.object({
  label: z.string().trim().min(1).max(PROFILE_LINK_LABEL_MAX_LENGTH),
  // z.string().url() would accept javascript: and data: addresses.
  url: z.httpUrl().max(PROFILE_LINK_URL_MAX_LENGTH),
});

export const zProfileLinks = z.array(zProfileLink).max(PROFILE_LINKS_MAX);

export const zProfileInterest = z.string().trim().min(1).max(PROFILE_INTEREST_MAX_LENGTH);

export const zProfileInterests = z
  .array(zProfileInterest)
  .max(PROFILE_INTERESTS_MAX)
  .superRefine((interests, ctx) => {
    const seen = new Set<string>();
    interests.forEach((interest, index) => {
      const key = interest.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          message: "Duplicate interest",
          path: [index],
          params: { duplicate: interest },
        });
      }
      seen.add(key);
    });
  });

// What an edit started from. Looser than the field rules, so a value stored under an older rule
// can still be sent back as it is; only bounded in size.
export const PROFILE_EXPECTED_ITEMS_MAX = 50;
const PROFILE_EXPECTED_TEXT_MAX = 1000;
export const zExpectedText = z.string().max(PROFILE_EXPECTED_TEXT_MAX);

export const zCreateUserProfileBody = z.object({
  termsVersion: zTermsVersion
    .optional()
    .describe(
      "Required with acceptedTerms on registration. The client reports the Contentful environment, entry ID, locale and publication time (UTC), separated by colons. Omit on profile edits.",
    ),
  acceptedTerms: z
    .literal(true)
    .optional()
    .describe("Required to create a profile or complete registration. Omit on profile edits."),
  firstName: z
    .string()
    .min(2)
    .optional()
    .describe("First name; required when the profile is created, left as stored when absent"),
  lastName: z
    .string()
    .min(2)
    .optional()
    .describe("Last name; required when the profile is created, left as stored when absent"),
  bio: z.string().optional().describe("Bio"),
  activated: z.boolean().optional().describe("Whether the profile is active or deactivated"),
  avatarUrl: z.string().nullable().optional().describe("Avatar URL seeded from OAuth provider"),
  position: zProfilePosition.optional().describe("Position; null or empty clears it"),
  affiliation: zProfileAffiliation.optional().describe("Affiliation; null or empty clears it"),
  country: zProfileCountry.optional().describe("ISO 3166-1 alpha-2 country code; null clears it"),
  links: zProfileLinks.optional().describe("Labeled links; an empty list clears them"),
  researchInterests: zProfileInterests
    .optional()
    .describe("Research interests; an empty list clears them"),
  expectedResearchInterests: z
    .array(zExpectedText)
    .max(PROFILE_EXPECTED_ITEMS_MAX)
    .optional()
    .describe(
      "The research interests this edit started from. Required with researchInterests when the profile exists; the save is refused with 409 when the stored list, order included, is different",
    ),
  expectedLinks: z
    .array(z.object({ label: zExpectedText, url: zExpectedText }))
    .max(PROFILE_EXPECTED_ITEMS_MAX)
    .optional()
    .describe(
      "The links this edit started from. Required with links when the profile exists; the save is refused with 409 when the stored list, order included, is different",
    ),
});

export const zCreateUserProfileResponse = z.object({});

export const zSetAffiliationFromRorBody = z.object({
  rorId: zRorId,
  shownName: z
    .string()
    .min(1)
    .max(PROFILE_EXPECTED_TEXT_MAX)
    .describe(
      "ROR's name for the record as the caller was shown it; refused with 409 when ROR's name is now different",
    ),
  expectedAffiliation: zExpectedText
    .nullable()
    .describe(
      "The affiliation this pick started from; refused with 409 when the stored affiliation is different",
    ),
  expectedAffiliationRor: zExpectedText
    .nullable()
    .describe(
      "The ROR identifier stored with the affiliation this pick started from; refused with 409 when the stored identifier is different",
    ),
});

export const zSetAffiliationFromRorResponse = z.object({
  affiliation: z.string().describe("ROR's name for the record, as stored"),
  affiliationRor: zRorId,
});

export const zUserProfile = z.object({
  userId: z.string().guid(),
  firstName: z.string(),
  lastName: z.string(),
  bio: z.string().nullable(),
  activated: z.boolean().nullable(),
  // Stored value returned as-is; format-validating on output can 500 user search.
  email: z.string().nullable(),
  avatarUrl: z.string().nullable().optional(),
});

export const zUserProfileList = z.array(zUserProfile);

export const zUserProfileResponse = zUserProfile.omit({ userId: true, email: true }).extend({
  orcidId: z
    .string()
    .nullable()
    .describe(
      "iD of the connected ORCID account; null when none is connected, when the profile is deactivated, or when it is not the caller's own",
    ),
  position: z
    .string()
    .nullable()
    .describe(
      "null when unset, when the profile is deactivated, or when it is not the caller's own",
    ),
  affiliation: z
    .string()
    .nullable()
    .describe(
      "null when unset, when the profile is deactivated, or when it is not the caller's own",
    ),
  affiliationRor: z
    .string()
    .nullable()
    .describe(
      "Bare ROR identifier of the affiliation; null when it has none, when the profile is deactivated, or when it is not the caller's own",
    ),
  orcidImportedAt: z
    .string()
    .datetime()
    .nullable()
    .describe(
      "When the profile last took values from the ORCID record; null when never, when the profile is deactivated, or when it is not the caller's own",
    ),
  country: z
    .string()
    .nullable()
    .describe(
      "ISO 3166-1 alpha-2 code; null when unset, when the profile is deactivated, or when it is not the caller's own",
    ),
  links: z
    .array(z.object({ label: z.string(), url: z.string() }))
    .describe("Empty when the profile is deactivated or when it is not the caller's own"),
  researchInterests: z
    .array(z.string())
    .describe("Empty when the profile is deactivated or when it is not the caller's own"),
});

export const zUserSearchResult = zUserProfile.extend({
  matchedEmail: z
    .boolean()
    .describe("Whether the query exactly matches this account's email, ignoring case"),
});
export const zUserSearchResultList = z.array(zUserSearchResult);
export type UserSearchResult = z.infer<typeof zUserSearchResult>;
export type UserSearchResultList = z.infer<typeof zUserSearchResultList>;

// Path parameters
export const zUserIdPathParam = z.object({
  id: z.string().guid().describe("ID of the user"),
});

// Webhook Schemas
export const zWebhookAuthHeader = z.object({
  "x-api-key-id": z.string(),
  "x-databricks-signature": z.string(),
  "x-databricks-timestamp": z.string(),
});

export const zUserMetadata = z.object({
  userId: z.string().guid(),
  firstName: z.string(),
  lastName: z.string(),
  avatarUrl: z.string().nullable(),
});

export const zWebhookSuccessResponse = z.object({
  success: z.boolean(),
  message: z.string(),
});

export const zWebhookErrorResponse = z.object({
  error: z.string(),
  message: z.string(),
  statusCode: z.number(),
});

// Infer types from Zod schemas
export type User = z.infer<typeof zUser>;
export type UserList = z.infer<typeof zUserList>;
export type UserProfileList = z.infer<typeof zUserProfileList>;
export type SearchUsersQuery = z.infer<typeof zSearchUsersQuery>;
export type UserIdPathParam = z.infer<typeof zUserIdPathParam>;
export type UserProfile = z.infer<typeof zUserProfile>;
export type UserProfileResponse = z.infer<typeof zUserProfileResponse>;
export type CreateUserProfileBody = z.infer<typeof zCreateUserProfileBody>;
export type ProfileLink = z.infer<typeof zProfileLink>;
/** The five researcher profile fields, each present, as a save body carries them. */
export type ProfileFields = Required<
  Pick<
    CreateUserProfileBody,
    "position" | "affiliation" | "country" | "links" | "researchInterests"
  >
>;
export type CreateUserProfileResponse = z.infer<typeof zCreateUserProfileResponse>;
export type SetAffiliationFromRorBody = z.infer<typeof zSetAffiliationFromRorBody>;
export type SetAffiliationFromRorResponse = z.infer<typeof zSetAffiliationFromRorResponse>;
export type WebhookAuthHeader = z.infer<typeof zWebhookAuthHeader>;
export type UserMetadata = z.infer<typeof zUserMetadata>;
export type WebhookSuccessResponse = z.infer<typeof zWebhookSuccessResponse>;
export type WebhookErrorResponse = z.infer<typeof zWebhookErrorResponse>;

// A resource blocks account deletion while the user is the last person answerable for it —
// `blockingResourcesQuery` defines what that means. Carries the resource's other collaborators
// so the dialog can suggest who to hand admin to.
export const zDeletionBlocker = z.object({
  resourceType: zSharingResourceType,
  id: z.string().guid(),
  name: z.string(),
  // Only experiments have a lifecycle status; the delete dialog badges it when present.
  status: zExperimentStatus.nullable(),
  candidates: z.array(zUserMetadata),
});

// A shared organization the user solely owns blocks too, whether or not it owns anything;
// never a personal workspace. A sibling of `resources` rather than a pseudo resource type,
// because it is cleared by promoting another owner or deleting it, never by the hand-off.
export const zDeletionBlockerOrganization = z.object({
  id: z.string().guid(),
  name: z.string(),
  slug: z.string(),
});

export const zDeletionBlockersResponse = z.object({
  resources: z.array(zDeletionBlocker),
  organizations: z.array(zDeletionBlockerOrganization),
});

export type DeletionBlocker = z.infer<typeof zDeletionBlocker>;
export type DeletionBlockerOrganization = z.infer<typeof zDeletionBlockerOrganization>;
export type DeletionBlockersResponse = z.infer<typeof zDeletionBlockersResponse>;

export const zInvitationStatus = z.enum(["pending", "accepted", "revoked"]);
export const zInvitationResourceType = z.enum(["platform", "experiment"]);

/**
 * The access tier an invitation confers on acceptance. Accepting one writes a grant,
 * so this is the grantable role set under the name this domain uses for it — aliased
 * rather than restated, since a divergence would let an invitation promise a tier the
 * sharing surface cannot grant.
 */
export const zInvitationTier = zShareableRole;

export const zInvitation = z.object({
  id: z.string().guid(),
  resourceType: zInvitationResourceType,
  resourceId: z.string().guid().nullable(),
  /** The invitee's address, shown only to whoever created the invitation. */
  email: z.string().email().nullable(),
  /** Access tier granted on acceptance. */
  tier: zInvitationTier,
  status: zInvitationStatus,
  invitedBy: z.string().guid(),
  invitedByName: z.string().optional(),
  resourceName: z.string().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const zInvitationList = z.array(zInvitation);

/**
 * An invitation carries exactly one choice: the access tier the invitee gets on
 * acceptance. It defaults to the lower of the two, so an invite always confers
 * something without having to grant full control.
 */
export const zCreateInvitationBody = z.object({
  resourceType: zInvitationResourceType,
  resourceId: z.string().guid(),
  email: z.string().email("Must be a valid email address"),
  tier: zInvitationTier.default("viewer").describe("Access tier to grant on acceptance"),
});

export const zInvitationIdPathParam = z.object({
  invitationId: z.string().guid().describe("ID of the invitation"),
});

export const zListInvitationsQuery = z.object({
  resourceType: zInvitationResourceType,
  resourceId: z.string().guid(),
});

export const zWhatsNewSeenResponse = z.object({
  lastSeenAt: z
    .string()
    .datetime()
    .nullable()
    .describe("ISO timestamp the user last opened the What's new panel; null = never seen"),
});

export const zMarkWhatsNewSeenBody = z.object({});

// Invitation types
export type InvitationStatus = z.infer<typeof zInvitationStatus>;
export type InvitationResourceType = z.infer<typeof zInvitationResourceType>;
export type InvitationTier = z.infer<typeof zInvitationTier>;
export type Invitation = z.infer<typeof zInvitation>;
export type CreateInvitationBody = z.infer<typeof zCreateInvitationBody>;
export type InvitationIdPathParam = z.infer<typeof zInvitationIdPathParam>;
export type ListInvitationsQuery = z.infer<typeof zListInvitationsQuery>;
export type WhatsNewSeenResponse = z.infer<typeof zWhatsNewSeenResponse>;
export type MarkWhatsNewSeenBody = z.infer<typeof zMarkWhatsNewSeenBody>;
