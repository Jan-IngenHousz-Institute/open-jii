import { PublicNavbar } from "@/components/navigation/public-navbar";
import { NewsletterSubscribeForm } from "@/components/newsletter/newsletter-subscribe-form";
import { PublicMetricsPanel } from "@/components/public-metrics/public-metrics-panel";
import { TranslationBundles } from "@/components/translation-bundles";
import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { draftMode } from "next/headers";
import { Suspense, cache } from "react";
import { HomeFooter } from "~/components/cms/footer";
import { HomeHero as HomeHeroComponent } from "~/components/cms/home/hero";
import { HomeKeyFeatures } from "~/components/cms/home/key-features";
import { HomeAboutMission } from "~/components/cms/home/mission";
import { HomePartners } from "~/components/cms/home/partners";
import { loadLivePages } from "~/components/cms/live-pages";
import { hasPublicAssistant } from "~/components/cms/public-assistant/load-public-assistant";
import { LiveNumbersPanel } from "~/components/cms/public-home/live-numbers-panel";
import { loadHomeProduct } from "~/components/cms/public-home/load-home-product";
import { loadPublicHome } from "~/components/cms/public-home/load-public-home";
import { PublicHome } from "~/components/cms/public-home/public-home";
import { PublicPage } from "~/components/cms/public-page";
import { loadPublicPlots } from "~/components/cms/public-plots/load-public-plots";
import { hasPublicProduct } from "~/components/cms/public-product/load-public-product";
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
import { loadNamespaceBundles } from "@repo/i18n/server";

interface HomePageProps {
  params: Promise<{ locale: string }>;
}

async function fetchHome(locale: string, preview: boolean) {
  const { previewClient, client } = await getContentfulClients();
  return (preview ? previewClient : client).pageHome({ locale, preview });
}

const getPublishedHome = unstable_cache(
  (locale: string) => fetchHome(locale, false),
  ["pageHome"],
  {
    revalidate: PUBLISHED_CONTENT_SECONDS,
  },
);

const getHomeData = cache(async (locale: string, preview: boolean) => {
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

export function generateMetadata({ params }: HomePageProps): Promise<Metadata> {
  return safeMetadata(async () => {
    const { locale } = await params;
    const { isEnabled: preview } = await draftMode();
    const landingMetadata =
      (await loadPublicHome(locale))?.landingMetadata ??
      (await getHomeData(locale, preview)).landingMetadata;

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
  const { isEnabled: preview } = await draftMode();
  const publicHome = await loadPublicHome(locale);

  if (publicHome) {
    const [product, hasProductPage, hasAssistant, plots] = await Promise.all([
      loadHomeProduct(locale),
      hasPublicProduct(locale),
      hasPublicAssistant(locale),
      loadPublicPlots(locale).catch(() => null),
    ]);
    return (
      <PublicPage locale={locale} footer={publicHome.footer}>
        <PublicHome
          hero={publicHome.hero}
          sections={publicHome.sections}
          product={product}
          hasProductPage={hasProductPage}
          partners={publicHome.partners}
          numbers={
            // Streamed, so the warehouse never holds up the page. React asks for a key when it is
            // still on its way as `PublicHome` renders.
            <Suspense key="numbers" fallback={null}>
              <LiveNumbersPanel locale={locale} />
            </Suspense>
          }
          locale={locale}
          hasAssistant={hasAssistant}
          availablePlots={plots?.plotIds ?? []}
          preview={preview}
        />
      </PublicPage>
    );
  }

  const { hero, mission, features, partners, footer } = await getHomeData(locale, preview);
  const [bundles, livePages] = await Promise.all([
    loadNamespaceBundles(locale, HOME_NAMESPACES),
    loadLivePages(locale),
  ]);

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
          livePages={livePages}
          preview={preview}
          newsletterSlot={<NewsletterSubscribeForm />}
        />
      </main>
    </TranslationBundles>
  );
}
