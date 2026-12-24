import { INDEXABLE } from "@/lib/site-url";
import type { Metadata } from "next";

import type { SeoFieldsFragment } from "@repo/cms/lib/__generated/sdk";

/** What a public page tells search engines: its SEO entry first, then its own words. */
export function publicMetadata(
  seo: SeoFieldsFragment | null,
  { title, description }: { title: string; description: string },
): Metadata {
  return {
    title: seo?.pageTitle ?? (title || undefined),
    description: seo?.pageDescription ?? (description || undefined),
    // Left to the root layout otherwise, which keeps test sites out of search engines.
    ...((seo?.noindex === true || seo?.nofollow === true) && {
      robots: { index: !seo.noindex && INDEXABLE, follow: !seo.nofollow },
    }),
  };
}
