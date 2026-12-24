import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { loadLivePages } from "~/components/cms/live-pages";
import { env } from "~/env";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { hasOAuthRequestInParams } from "~/lib/oauth-request-url";
import { withinTimeLimit } from "~/lib/time-limit";
import type { SearchParamType } from "~/util/searchParams";

import { isPageToCome, publicNavigationHref } from "./public-navigation-links";
import type { PublicNavigationLink } from "./public-navigation-links";
import { UnifiedNavbar } from "./unified-navbar/unified-navbar";

async function fetchNavigation(locale: string, preview: boolean) {
  const { client, previewClient } = await getContentfulClients();
  const data = await (preview ? previewClient : client).publicNavigation({ locale, preview });
  const collection = data.footerCollection?.items[0]?.navigationButtonsCollection;
  if (!collection) return null;

  const seen = new Set<string>();
  const links = collection.items.flatMap((item): PublicNavigationLink[] => {
    const label = item?.label?.trim();
    const href = item?.url ? publicNavigationHref(item.url, locale) : null;
    if (!item || !label || !href || seen.has(item.sys.id)) return [];
    seen.add(item.sys.id);
    return [{ id: item.sys.id, label, href }];
  });
  return collection.items.length > 0 && links.length === 0 ? null : links;
}

const getPublishedNavigation = unstable_cache(
  (locale: string) => fetchNavigation(locale, false),
  ["public-navigation"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

/** The links editors chose, without the ones to pages that are not live, or null for our own. */
async function loadLinks(locale: string, isAuthPage: boolean) {
  const { isEnabled: preview } = await draftMode();
  const navigation = preview ? fetchNavigation(locale, true) : getPublishedNavigation(locale);
  const [links, livePages] = await Promise.all([
    isAuthPage ? withinTimeLimit(navigation, null) : navigation,
    loadLivePages(locale),
  ]);
  const live = links?.filter(({ href }) => !isPageToCome(href, livePages)) ?? null;
  return links?.length && live?.length === 0 ? null : live;
}

export async function PublicNavbar({
  locale,
  isHomePage = false,
  isAuthPage = false,
  searchParams,
}: {
  locale: string;
  isHomePage?: boolean;
  /** Does not let a slow Contentful hold up signing in: a request from an app expires meanwhile. */
  isAuthPage?: boolean;
  searchParams?: Record<string, SearchParamType>;
}) {
  // Keeps home and sign-in reachable if CMS content is unavailable.
  const links = await loadLinks(locale, isAuthPage).catch(() => null);
  return (
    <UnifiedNavbar
      locale={locale}
      isHomePage={isHomePage}
      links={links}
      documentNavigation={
        searchParams !== undefined &&
        hasOAuthRequestInParams(searchParams, env.NEXT_PUBLIC_BASE_URL)
      }
    />
  );
}
