import { unstable_cache } from "next/cache";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { withoutUnpublishedLinks } from "~/lib/contentful-partial";
import { orLastAnswer } from "~/lib/last-answer";

async function fetchReleasesPhoto(locale: string, preview: boolean) {
  const { client, previewClient } = await getContentfulClients();
  const data = await withoutUnpublishedLinks(
    (preview ? previewClient : client).releasesPhoto({ locale, preview }),
  );
  return data.landingMetadataCollection?.items[0] ?? null;
}

const getPublishedReleasesPhoto = unstable_cache(
  (locale: string) => fetchReleasesPhoto(locale, false),
  ["releasesPhoto"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

/** The photo that opens the releases page, or null. The page also stands without it. */
export const loadReleasesPhoto = (locale: string, preview: boolean) =>
  orLastAnswer(
    `releasesPhoto ${locale}`,
    () => (preview ? fetchReleasesPhoto(locale, true) : getPublishedReleasesPhoto(locale)),
    null,
  );
