import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { cache } from "react";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { withoutUnpublishedLinks } from "~/lib/contentful-partial";

import { readPublicHome } from "../public-home/load-public-home";

async function fetchPublicProduct(locale: string, preview: boolean) {
  const { client, previewClient } = await getContentfulClients();
  const data = await withoutUnpublishedLinks(
    (preview ? previewClient : client).publicProduct({ locale, preview }),
  );
  return data.pageHomeFeaturesCollection?.items[0] ?? null;
}

const getPublishedPublicProduct = unstable_cache(
  (locale: string) => fetchPublicProduct(locale, false),
  ["publicProduct"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

/**
 * What the Product page shows, or null while there is no such page: before the launch of the new
 * home page, or without a title. Throws when Contentful cannot be read, so that a page that is
 * cached already stays up instead of turning into "not found".
 */
export const loadPublicProduct = cache(async (locale: string) => {
  const { isEnabled: preview } = await draftMode();
  const home = await readPublicHome(locale);
  if (!home) return null;

  const entry = await (preview
    ? fetchPublicProduct(locale, true)
    : getPublishedPublicProduct(locale));
  const page = entry?.productPage;
  return page && fillPlaceholders(page.title, locale)
    ? { page, seo: entry.productSeo, footer: home.footer }
    : null;
});

/** Whether other pages may lead to the Product page. */
export async function hasPublicProduct(locale: string) {
  try {
    return (await loadPublicProduct(locale)) !== null;
  } catch {
    return false;
  }
}
