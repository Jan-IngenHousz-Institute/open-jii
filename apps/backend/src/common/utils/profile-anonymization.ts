import type { AnyColumn, ProfileLink, SQL } from "@repo/database";
import { sql, organizationMembers, profiles, users } from "@repo/database";

/** The name columns of `profiles` or of an alias, for a query that joins more than one person. */
type ProfileNameColumns = Record<"firstName" | "lastName" | "activated", AnyColumn>;

/**
 * Creates SQL CASE expressions to anonymize profile fields when activated = false
 * Returns the actual values when activated = true, and generic placeholders when activated = false
 */
export const getAnonymizedFirstName = (profile: ProfileNameColumns = profiles): SQL<string> =>
  sql`CASE WHEN ${profile.activated} = true THEN ${profile.firstName} ELSE 'Unknown' END`;

export const getAnonymizedLastName = (profile: ProfileNameColumns = profiles): SQL<string> =>
  sql`CASE WHEN ${profile.activated} = true THEN ${profile.lastName} ELSE 'User' END`;

export const getAnonymizedBio = (): SQL<string | null> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${profiles.bio} ELSE NULL END`;

export const getAnonymizedAvatarUrl = (): SQL<string | null> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${profiles.avatarUrl} ELSE NULL END`;

export const getAnonymizedPosition = (): SQL<string | null> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${profiles.position} ELSE NULL END`;

export const getAnonymizedAffiliation = (): SQL<string | null> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${profiles.affiliation} ELSE NULL END`;

export const getAnonymizedAffiliationRor = (): SQL<string | null> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${profiles.affiliationRor} ELSE NULL END`;

export const getAnonymizedOrcidImportedAt = (): SQL<Date | null> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${profiles.orcidImportedAt} ELSE NULL END`.mapWith(
    profiles.orcidImportedAt,
  );

export const getAnonymizedCountry = (): SQL<string | null> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${profiles.country} ELSE NULL END`;

export const getAnonymizedLinks = (): SQL<ProfileLink[]> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${profiles.links} ELSE '[]'::jsonb END`.mapWith(
    profiles.links,
  );

export const getAnonymizedResearchInterests = (): SQL<string[]> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${profiles.researchInterests} ELSE '{}'::text[] END`.mapWith(
    profiles.researchInterests,
  );

export const getAnonymizedEmail = (): SQL<string | null> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${users.email} ELSE NULL END`;

// A deactivated profile lists nothing; the stored choice comes back on reactivation.
export const getAnonymizedShowOnProfile = (): SQL<boolean> =>
  sql`CASE WHEN ${profiles.activated} = true THEN ${organizationMembers.showOnProfile} ELSE false END`;
