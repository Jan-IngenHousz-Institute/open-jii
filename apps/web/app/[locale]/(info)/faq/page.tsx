import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { FaqContent } from "~/components/cms/faq";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { safeMetadata } from "~/lib/safe-metadata";

import type { PageFaqFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import type { Locale } from "@repo/i18n/config";
import { isKnownLocale } from "@repo/i18n/config";

interface FaqPageProps {
  params: Promise<{ locale: string }>;
}

async function fetchFaq(locale: Locale, preview: boolean) {
  const { previewClient, client } = await getContentfulClients();
  return (preview ? previewClient : client).pageFaq({ locale, preview });
}

const getPublishedFaq = unstable_cache((locale: Locale) => fetchFaq(locale, false), ["pageFaq"], {
  revalidate: PUBLISHED_CONTENT_SECONDS,
});

const getFaqData = cache(async (locale: Locale, preview: boolean) => {
  const faqQuery = await (preview ? fetchFaq(locale, true) : getPublishedFaq(locale));
  return faqQuery.pageFaqCollection?.items[0] as PageFaqFieldsFragment;
});

export async function generateMetadata({ params }: FaqPageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isKnownLocale(locale)) {
    notFound();
  }

  return safeMetadata(async () => {
    const { isEnabled: preview } = await draftMode();
    const faq = await getFaqData(locale, preview);

    const metadata: Metadata = {};

    if (faq.pageTitle) {
      metadata.title = faq.pageTitle;
    }

    if (faq.pageDescription) {
      metadata.description = faq.pageDescription;
    }

    return metadata;
  });
}

export default async function FaqPage({ params }: FaqPageProps) {
  const { locale } = await params;
  if (!isKnownLocale(locale)) {
    notFound();
  }

  const { isEnabled: preview } = await draftMode();
  const faq = await getFaqData(locale, preview);

  return <FaqContent faq={faq} locale={locale} preview={preview} />;
}
