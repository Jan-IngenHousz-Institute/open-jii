import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { PoliciesContent } from "~/components/cms/policies";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { getContentfulClients } from "~/lib/contentful";
import { safeMetadata } from "~/lib/safe-metadata";

import type { PagePoliciesFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import type { Locale } from "@repo/i18n/config";
import { isKnownLocale } from "@repo/i18n/config";

interface PoliciesPageProps {
  params: Promise<{ locale: string }>;
}

async function fetchPolicies(locale: Locale, preview: boolean) {
  const { previewClient, client } = await getContentfulClients();
  return (preview ? previewClient : client).pagePolicies({ locale, preview });
}

const getPublishedPolicies = unstable_cache(
  (locale: Locale) => fetchPolicies(locale, false),
  ["pagePolicies"],
  {
    revalidate: PUBLISHED_CONTENT_SECONDS,
  },
);

const getPoliciesData = cache(async (locale: Locale, preview: boolean) => {
  const policiesQuery = await (preview
    ? fetchPolicies(locale, true)
    : getPublishedPolicies(locale));
  return policiesQuery.pagePoliciesCollection?.items[0] as PagePoliciesFieldsFragment;
});

export async function generateMetadata({ params }: PoliciesPageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isKnownLocale(locale)) {
    notFound();
  }

  return safeMetadata(async () => {
    const { isEnabled: preview } = await draftMode();
    const policies = await getPoliciesData(locale, preview);

    const metadata: Metadata = {};

    if (policies.pageTitle) {
      metadata.title = policies.pageTitle;
    }

    if (policies.pageDescription) {
      metadata.description = policies.pageDescription;
    }

    return metadata;
  });
}

export default async function PoliciesPage({ params }: PoliciesPageProps) {
  const { locale } = await params;
  if (!isKnownLocale(locale)) {
    notFound();
  }

  const { isEnabled: preview } = await draftMode();
  const policies = await getPoliciesData(locale, preview);

  return <PoliciesContent policies={policies} locale={locale} preview={preview} />;
}
