import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { cache } from "react";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { withoutUnpublishedLinks } from "~/lib/contentful-partial";
import { orLastAnswer } from "~/lib/last-answer";

import { present } from "./types";

async function fetchPublicHome(locale: string, preview: boolean) {
  const { client, previewClient } = await getContentfulClients();
  const data = await withoutUnpublishedLinks(
    (preview ? previewClient : client).publicHome({ locale, preview }),
  );
  return {
    hero: data.pageHomeHeroCollection?.items[0] ?? null,
    sections: data.pageHomeFeaturesCollection?.items[0] ?? null,
    partners: data.pageHomePartnersCollection?.items[0] ?? null,
    footer: data.footerCollection?.items[0] ?? null,
    landingMetadata: data.landingMetadataCollection?.items[0] ?? null,
  };
}

const getPublishedPublicHome = unstable_cache(
  (locale: string) => fetchPublicHome(locale, false),
  ["publicHome"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

/**
 * The 2027 home page, or null while editors have not published it: both the headline of the opening
 * and the sections under it, which are two entries. Publishing them is the launch, so every page
 * that changes with it asks here. In draft mode the drafts decide.
 */
export const readPublicHome = cache(async (locale: string) => {
  const { isEnabled: preview } = await draftMode();
  const home = await (preview ? fetchPublicHome(locale, true) : getPublishedPublicHome(locale));
  const { hero, sections } = home;
  const hasSections = present(sections?.sectionsCollection).some(({ title }) =>
    fillPlaceholders(title, locale),
  );
  const hasHeadline = fillPlaceholders(hero?.headline, locale) !== "";
  return hero && hasHeadline && sections && hasSections ? { ...home, hero, sections } : null;
});

/**
 * The same for pages that also have a look from before the launch. They show that look while nothing
 * is published, and when Contentful does not answer and this server has not seen the new home page.
 */
export const loadPublicHome = cache((locale: string) =>
  orLastAnswer(`publicHome ${locale}`, () => readPublicHome(locale), null),
);

export async function isPublicSiteLaunched(locale: string) {
  return (await loadPublicHome(locale)) !== null;
}
