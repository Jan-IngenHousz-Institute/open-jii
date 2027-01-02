import { fillPlaceholders } from "@/lib/public-plots/fill-placeholders";
import type { Metadata } from "next";
import { draftMode } from "next/headers";
import { notFound } from "next/navigation";
import { loadPublicAssistant } from "~/components/cms/public-assistant/load-public-assistant";
import { PublicAssistant } from "~/components/cms/public-assistant/public-assistant";
import { firstParagraph } from "~/components/cms/public-home/public-rich-text";
import { publicMetadata } from "~/components/cms/public-metadata";
import { PublicPage } from "~/components/cms/public-page";
import { buildTimeLocaleParams } from "~/lib/contentful";
import { safeMetadata } from "~/lib/safe-metadata";

interface AssistantPageProps {
  params: Promise<{ locale: string }>;
}

// Regenerated at most this often, which is also how long the release switch takes to reach the
// page. A literal, as Next requires.
export const revalidate = 300;

export const generateStaticParams = buildTimeLocaleParams;

export function generateMetadata({ params }: AssistantPageProps): Promise<Metadata> {
  return safeMetadata(async () => {
    const { locale } = await params;
    const assistant = await loadPublicAssistant(locale);
    if (!assistant) return {};
    return publicMetadata(assistant.seo, {
      title: fillPlaceholders(assistant.page.title, locale),
      description: firstParagraph(assistant.page.text?.json, locale),
    });
  });
}

export default async function AssistantPage({ params }: AssistantPageProps) {
  const { locale } = await params;
  const { isEnabled: preview } = await draftMode();
  const assistant = await loadPublicAssistant(locale);
  if (!assistant) notFound();

  return (
    <PublicPage locale={locale} footer={assistant.footer}>
      <PublicAssistant page={assistant.page} locale={locale} preview={preview} />
    </PublicPage>
  );
}
