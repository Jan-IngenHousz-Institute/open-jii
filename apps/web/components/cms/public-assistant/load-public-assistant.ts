import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { cache } from "react";
import { env } from "~/env";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { withoutUnpublishedLinks } from "~/lib/contentful-partial";
import { orLastAnswer } from "~/lib/last-answer";
import { isFeatureFlagEnabled } from "~/lib/posthog-server";

import { FEATURE_FLAGS } from "@repo/analytics";

import { readPublicHome } from "../public-home/load-public-home";

async function fetchPublicAssistant(locale: string, preview: boolean) {
  const { client, previewClient } = await getContentfulClients();
  const data = await withoutUnpublishedLinks(
    (preview ? previewClient : client).publicAssistant({ locale, preview }),
  );
  return data.pageHomeFeaturesCollection?.items[0] ?? null;
}

const getPublishedPublicAssistant = unstable_cache(
  (locale: string) => fetchPublicAssistant(locale, false),
  ["publicAssistant"],
  { revalidate: PUBLISHED_CONTENT_SECONDS },
);

// Asked for nobody in particular, so that the pages stay the same for everyone and can be cached.
const isReleased = () =>
  isFeatureFlagEnabled(FEATURE_FLAGS.PUBLIC_ASSISTANT_PAGE, undefined, {
    environment: env.NEXT_PUBLIC_ENVIRONMENT,
  });

/**
 * What the assistant page shows, or null while there is no such page: before the launch of the new
 * home page, while its release switch is off, or without a title. In draft mode the switch does not
 * count, so that editors can finish the texts first. Throws when Contentful cannot be read, so that
 * a page that is cached already stays up instead of turning into "not found".
 */
export const loadPublicAssistant = cache(async (locale: string) => {
  const { isEnabled: preview } = await draftMode();
  const home = await readPublicHome(locale);
  if (!home || !(preview || (await isReleased()))) return null;

  const entry = await (preview
    ? fetchPublicAssistant(locale, true)
    : getPublishedPublicAssistant(locale));
  const page = entry?.assistantPage;
  return page && fillPlaceholders(page.title, locale)
    ? { page, seo: entry.assistantSeo, footer: home.footer }
    : null;
});

/** Whether other pages may lead to the assistant page. */
export const hasPublicAssistant = (locale: string) =>
  orLastAnswer(
    `hasPublicAssistant ${locale}`,
    async () => (await loadPublicAssistant(locale)) !== null,
    false,
  );
