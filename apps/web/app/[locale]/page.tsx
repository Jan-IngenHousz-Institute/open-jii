import { PublicNavbar } from "@/components/navigation/public-navbar";
import { NewsletterSubscribeForm } from "@/components/newsletter/newsletter-subscribe-form";
import { PublicMetricsPanel } from "@/components/public-metrics/public-metrics-panel";
import { TranslationBundles } from "@/components/translation-bundles";
import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense, cache } from "react";
import { HomeFooter } from "~/components/cms/footer";
import { HomeHero as HomeHeroComponent } from "~/components/cms/home/hero";
import { HomeKeyFeatures } from "~/components/cms/home/key-features";
import { HomeAboutMission } from "~/components/cms/home/mission";
import { HomePartners } from "~/components/cms/home/partners";
import { PUBLISHED_CONTENT_SECONDS } from "~/lib/cms-cache";
import { buildTimeLocaleParams, getContentfulClients } from "~/lib/contentful";
import { safeMetadata } from "~/lib/safe-metadata";

import type {
  PageHomeMissionFieldsFragment,
  PageHomeHeroFieldsFragment,
  PageHomeFeaturesFieldsFragment,
  PageHomePartnersFieldsFragment,
  FooterFieldsFragment,
  LandingMetadataFieldsFragment,
} from "@repo/cms/lib/__generated/sdk";
import type { Namespace } from "@repo/i18n";
import type { Locale } from "@repo/i18n/config";
import { isKnownLocale } from "@repo/i18n/config";
import { loadNamespaceBundles } from "@repo/i18n/server";

interface HomePageProps {
  params: Promise<{ locale: string }>;
}

async function fetchHome(locale: Locale, preview: boolean) {
  const { previewClient, client } = await getContentfulClients();
  return (preview ? previewClient : client).pageHome({ locale, preview });
}

const getPublishedHome = unstable_cache(
  (locale: Locale) => fetchHome(locale, false),
  ["pageHome"],
  {
    revalidate: PUBLISHED_CONTENT_SECONDS,
  },
);

const getHomeData = cache(async (locale: Locale, preview: boolean) => {
  const homeData = await (preview ? fetchHome(locale, true) : getPublishedHome(locale));
  return {
    hero: homeData.pageHomeHeroCollection?.items[0] as PageHomeHeroFieldsFragment,
    mission: homeData.pageHomeMissionCollection?.items[0] as PageHomeMissionFieldsFragment,
    features: homeData.pageHomeFeaturesCollection?.items[0] as PageHomeFeaturesFieldsFragment,
    partners: homeData.pageHomePartnersCollection?.items[0] as PageHomePartnersFieldsFragment,
    footer: homeData.footerCollection?.items[0] as FooterFieldsFragment,
    landingMetadata: homeData.landingMetadataCollection?.items[0] as LandingMetadataFieldsFragment,
  };
});

export async function generateMetadata({ params }: HomePageProps): Promise<Metadata> {
  const { locale } = await params;
  if (!isKnownLocale(locale)) {
    notFound();
  }

  return safeMetadata(async () => {
    const { isEnabled: preview } = await draftMode();
    const { landingMetadata } = await getHomeData(locale, preview);

    const metadata: Metadata = {};

    if (landingMetadata.title) {
      metadata.title = landingMetadata.title;
    }

    if (landingMetadata.description) {
      metadata.description = landingMetadata.description;
    }

    return metadata;
  });
}

const HOME_NAMESPACES: Namespace[] = ["newsletter", "publicMetrics"];

// Regenerated at most this often; matches the alerts bar's 300 s cache. A literal, as Next requires.
export const revalidate = 300;

export const generateStaticParams = buildTimeLocaleParams;

export default async function Home({ params }: HomePageProps) {
  const { locale } = await params;
  if (!isKnownLocale(locale)) {
    notFound();
  }

  const { isEnabled: preview } = await draftMode();
  const { hero, mission, features, partners, footer } = await getHomeData(locale, preview);
  const bundles = await loadNamespaceBundles(locale, HOME_NAMESPACES);

  return (
    <TranslationBundles resources={bundles}>
      <PublicNavbar locale={locale} isHomePage={true} />
      <main className="flex min-h-screen flex-col items-center">
        {/* Hero Section */}
        <HomeHeroComponent heroData={hero} preview={preview} locale={locale} />

        {/* Partners Section */}
        <HomePartners partnersData={partners} preview={preview} locale={locale} />

        {/* About & Mission Section */}
        <HomeAboutMission missionData={mission} preview={preview} locale={locale} />

        {/* Features Section */}
        <HomeKeyFeatures featuresData={features} preview={preview} locale={locale} />

        {/* Platform Metrics Section: streamed, so the warehouse never holds up the page. */}
        <Suspense fallback={null}>
          <PublicMetricsPanel locale={locale} />
        </Suspense>

        {/* Footer */}
        <HomeFooter
          locale={locale}
          footerData={footer}
          preview={preview}
          newsletterSlot={<NewsletterSubscribeForm />}
        />
      </main>
    </TranslationBundles>
  );
}
