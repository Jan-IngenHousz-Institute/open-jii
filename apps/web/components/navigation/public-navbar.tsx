import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { env } from "~/env";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { hasOAuthRequestInParams } from "~/lib/oauth-request-url";
import type { SearchParamType } from "~/util/searchParams";

import type { Locale } from "@repo/i18n/config";

import { publicNavigationHref } from "./public-navigation-links";
import type { PublicNavigationLink } from "./public-navigation-links";
import { UnifiedNavbar } from "./unified-navbar/unified-navbar";

async function fetchNavigation(locale: Locale, preview: boolean) {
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
  (locale: Locale) => fetchNavigation(locale, false),
  ["public-navigation"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

export async function PublicNavbar({
  locale,
  isHomePage = false,
  searchParams,
}: {
  locale: Locale;
  isHomePage?: boolean;
  searchParams?: Record<string, SearchParamType>;
}) {
  const { isEnabled: preview } = await draftMode();
  let links: PublicNavigationLink[] | null = null;
  try {
    links = await (preview ? fetchNavigation(locale, true) : getPublishedNavigation(locale));
  } catch {
    // Keep home and sign-in reachable if CMS content is unavailable.
  }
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
