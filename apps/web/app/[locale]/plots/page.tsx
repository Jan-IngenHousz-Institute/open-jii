import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import type { Metadata } from "next";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import { publicMetadata } from "~/components/cms/public-metadata";
import { PublicPage } from "~/components/cms/public-page";
import { loadPublicPlots } from "~/components/cms/public-plots/load-public-plots";
import { PublicPlots } from "~/components/cms/public-plots/public-plots";
import { buildTimeLocaleParams } from "~/lib/contentful";
import { safeMetadata } from "~/lib/safe-metadata";

interface PlotsPageProps {
  params: Promise<{ locale: string }>;
}

// Regenerated at most this often; matches the alerts bar's 300 s cache. A literal, as Next requires.
export const revalidate = 300;

export const generateStaticParams = buildTimeLocaleParams;

export function generateMetadata({ params }: PlotsPageProps): Promise<Metadata> {
  return safeMetadata(async () => {
    const { locale } = await params;
    const page = await loadPublicPlots(locale);
    if (!page) return {};

    const { plotsTitle, plotsIntro, plotsSeo } = page.plots;
    return publicMetadata(plotsSeo, {
      title: fillPlaceholders(plotsTitle, locale),
      description: fillPlaceholders(plotsIntro, locale),
    });
  });
}

export default async function PlotsPage({ params }: PlotsPageProps) {
  const { locale } = await params;
  const { isEnabled: preview } = await draftMode();
  const page = await loadPublicPlots(locale);
  if (!page) notFound();

  return (
    <PublicPage locale={locale} footer={page.footer}>
      <PublicPlots plots={page.plots} locale={locale} preview={preview} />
    </PublicPage>
  );
}
