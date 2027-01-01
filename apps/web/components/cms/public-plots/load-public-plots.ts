import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { cache } from "react";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { withoutUnpublishedLinks } from "~/lib/contentful-partial";

import { readPublicHome } from "../public-home/load-public-home";
import { shownPlots } from "./shown-plots";

async function fetchPublicPlots(locale: string, preview: boolean) {
  const { client, previewClient } = await getContentfulClients();
  const data = await withoutUnpublishedLinks(
    (preview ? previewClient : client).publicPlots({ locale, preview }),
  );
  return data.pageHomeFeaturesCollection?.items[0] ?? null;
}

const getPublishedPublicPlots = unstable_cache(
  (locale: string) => fetchPublicPlots(locale, false),
  ["publicPlots"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

/**
 * What the Plots page shows, or null while there is no such page: before the launch of the new home
 * page, or without a plot. Throws when Contentful cannot be read, so that a page that is cached
 * already stays up instead of turning into "not found".
 */
export const loadPublicPlots = cache(async (locale: string) => {
  const home = await readPublicHome(locale);
  if (!home) return null;

  const { isEnabled: preview } = await draftMode();
  const plots = await (preview ? fetchPublicPlots(locale, true) : getPublishedPublicPlots(locale));
  const plotIds = shownPlots(plots, locale).map(({ id }) => id);
  return plots && plotIds.length > 0 ? { plots, plotIds, footer: home.footer } : null;
});
