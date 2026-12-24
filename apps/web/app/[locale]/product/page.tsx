import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import type { Metadata } from "next";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import { hasPublicAssistant } from "~/components/cms/public-assistant/load-public-assistant";
import { firstParagraph } from "~/components/cms/public-home/public-rich-text";
import { publicMetadata } from "~/components/cms/public-metadata";
import { PublicPage } from "~/components/cms/public-page";
import { loadPublicProduct } from "~/components/cms/public-product/load-public-product";
import { PublicProduct } from "~/components/cms/public-product/public-product";
import { buildTimeLocaleParams } from "~/lib/contentful";
import { safeMetadata } from "~/lib/safe-metadata";

interface ProductPageProps {
  params: Promise<{ locale: string }>;
}

// Regenerated at most this often, which is also how long the assistants' release switch takes to
// reach the page. A literal, as Next requires.
export const revalidate = 300;

export const generateStaticParams = buildTimeLocaleParams;

export function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  return safeMetadata(async () => {
    const { locale } = await params;
    const product = await loadPublicProduct(locale);
    if (!product) return {};
    return publicMetadata(product.seo, {
      title: fillPlaceholders(product.page.title, locale),
      description: firstParagraph(product.page.text?.json, locale),
    });
  });
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { locale } = await params;
  const { isEnabled: preview } = await draftMode();
  const product = await loadPublicProduct(locale);
  if (!product) notFound();

  return (
    <PublicPage locale={locale} footer={product.footer}>
      <PublicProduct
        page={product.page}
        locale={locale}
        preview={preview}
        hasAssistant={await hasPublicAssistant(locale)}
      />
    </PublicPage>
  );
}
