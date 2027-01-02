import { z } from "zod";

// Local builds and browser tests can run without Contentful. Never attribute a
// publication to those sign-ups, or accept this marker on a deployed API.
export const LOCAL_TERMS_VERSION = "local-unpublished";

export function isLocalTermsOrigin(url: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
}

const publishedAt = z.iso.datetime({ precision: 3 });
const publication = z
  .string()
  .regex(/^[\w-]{1,64}:[\w-]{1,64}:[a-z]{2}-[A-Z]{2}:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(
    (value) => publishedAt.safeParse(value.slice(-24)).success,
    "Invalid terms publication date",
  );

export const zTermsVersion = z.union([publication, z.literal(LOCAL_TERMS_VERSION)]);

/** Identify the localized publication the client offered, even across a later republish. */
export function termsVersionOf(
  sys: { environmentId: string; id: string; publishedAt: string | null } | undefined,
  locale: string,
): string | null {
  if (!sys?.publishedAt) return null;
  const time = Date.parse(sys.publishedAt);
  if (!Number.isFinite(time)) return null;
  const version = [sys.environmentId, sys.id, locale, new Date(time).toISOString()].join(":");
  return publication.safeParse(version).success ? version : null;
}
