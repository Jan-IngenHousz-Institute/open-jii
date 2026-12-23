import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { cache } from "react";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { withoutUnpublishedLinks } from "~/lib/contentful-partial";

async function fetchHomeProduct(locale: string, preview: boolean) {
  const { client, previewClient } = await getContentfulClients();
  const data = await withoutUnpublishedLinks(
    (preview ? previewClient : client).publicHomeProduct({ locale, preview }),
  );
  return data.pageHomeFeaturesCollection?.items[0] ?? null;
}

const getPublishedHomeProduct = unstable_cache(
  (locale: string) => fetchHomeProduct(locale, false),
  ["publicHomeProduct"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

/** What the home page shows of the software. Without it the rest of the page still stands. */
export const loadHomeProduct = cache(async (locale: string) => {
  const { isEnabled: preview } = await draftMode();
  return (preview ? fetchHomeProduct(locale, true) : getPublishedHomeProduct(locale)).catch(
    () => null,
  );
});
