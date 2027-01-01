import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import type { StaticImageData } from "next/image";
import { isPublicSiteLaunched } from "~/components/cms/public-home/load-public-home";
import { hasImage, photoUrl } from "~/components/cms/public-home/public-photo";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { withoutUnpublishedLinks } from "~/lib/contentful-partial";
import { withinTimeLimit } from "~/lib/time-limit";
import loginBackground1 from "~/public/login-background-1.jpg";
import loginBackground2 from "~/public/login-background-2.jpg";
import loginBackground3 from "~/public/login-background-3.jpg";
import loginBackground4 from "~/public/login-background-4.jpg";

// Imported rather than referenced by path, so their optimized copies are cached as immutable
// instead of being re-encoded every few hours for whoever happens to come next.
const BUNDLED = [loginBackground1, loginBackground2, loginBackground3, loginBackground4];

export type AuthPhoto = StaticImageData | string;

async function fetchPhotos(locale: string, preview: boolean) {
  const { client, previewClient } = await getContentfulClients();
  const data = await withoutUnpublishedLinks(
    (preview ? previewClient : client).loginPhotos({ locale, preview }),
  );
  const photos = data.landingMetadataCollection?.items[0]?.loginPhotosCollection?.items ?? [];
  return photos.filter(hasImage).map(photoUrl);
}

const getPublishedPhotos = unstable_cache(
  (locale: string) => fetchPhotos(locale, false),
  ["loginPhotos"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

const pickOne = (photos: AuthPhoto[]) =>
  photos[Math.floor(Math.random() * photos.length)] ?? photos[0];

/**
 * How a sign-in page looks: whether in the public look, and with which photo. The photo is one that
 * editors chose. Before the launch, or while there are none in time, it is one of our own.
 */
export async function loadAuthLook(
  locale: string,
): Promise<{ isLaunched: boolean; photo: AuthPhoto }> {
  const { isEnabled: preview } = await draftMode();
  const launch = isPublicSiteLaunched(locale);
  const photos = launch.then((isLaunched) => {
    if (!isLaunched) return [];
    return preview ? fetchPhotos(locale, true) : getPublishedPhotos(locale);
  });
  const [isLaunched, chosen] = await Promise.all([launch, withinTimeLimit(photos, [])]);
  return { isLaunched, photo: pickOne(chosen.length > 0 ? chosen : BUNDLED) };
}
