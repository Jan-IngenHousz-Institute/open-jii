import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { loadLivePages } from "~/components/cms/live-pages";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { withoutUnpublishedLinks } from "~/lib/contentful-partial";

import { isPageToCome, publicNavigationHref, withOwnDocs } from "../public-navigation-links";
import type { PublicNavigationLink } from "../public-navigation-links";

async function fetchNavigation(locale: string, preview: boolean) {
  const { client, previewClient } = await getContentfulClients();
  const data = await withoutUnpublishedLinks(
    (preview ? previewClient : client).publicNavigation({ locale, preview }),
  );
  const buttons = data.footerCollection?.items[0]?.navigationButtonsCollection?.items ?? [];

  const links = new Map<string, PublicNavigationLink>();
  for (const button of buttons) {
    const label = button?.label?.trim();
    const href = button?.url ? publicNavigationHref(button.url, locale) : null;
    if (button && label && href)
      links.set(button.sys.id, { id: button.sys.id, label, href: withOwnDocs(href) });
  }
  return [...links.values()];
}

const getPublishedNavigation = unstable_cache(
  (locale: string) => fetchNavigation(locale, false),
  ["public-header-links"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

/**
 * The links editors chose for the header, without the ones to pages that are not live, or none while
 * Contentful cannot be read.
 */
export async function loadPublicNavigation(locale: string): Promise<PublicNavigationLink[]> {
  const { isEnabled: preview } = await draftMode();
  try {
    const [links, livePages] = await Promise.all([
      preview ? fetchNavigation(locale, true) : getPublishedNavigation(locale),
      loadLivePages(locale),
    ]);
    return links.filter(({ href }) => !isPageToCome(href, livePages));
  } catch {
    // The header has its own links home, to log in and to the platform.
    return [];
  }
}
