import { PublicHeader } from "@/components/navigation/public-header/public-header";
import { NewsletterSubscribeForm } from "@/components/newsletter/newsletter-subscribe-form";
import { PublicBody } from "@/components/public-site/page-transition";
import { PublicSite } from "@/components/public-site/public-site";
import { TranslationBundles } from "@/components/translation-bundles";
import { draftMode } from "next/headers";
import type { ComponentProps, ReactNode } from "react";

import type { Namespace } from "@repo/i18n";
import { loadNamespaceBundles } from "@repo/i18n/server";

import { loadLivePages } from "./live-pages";
import { PublicFooter } from "./public-footer";

const NAMESPACES: Namespace[] = ["newsletter", "publicMetrics", "publicNavigation", "publicSite"];

interface PublicPageProps {
  locale: string;
  footer: ComponentProps<typeof PublicFooter>["footerData"];
  children: ReactNode;
}

/** A page in the public look, between the public header and footer. */
export async function PublicPage({ locale, footer, children }: PublicPageProps) {
  const { isEnabled: preview } = await draftMode();

  return (
    <TranslationBundles resources={await loadNamespaceBundles(locale, NAMESPACES)}>
      <PublicHeader locale={locale} />
      <PublicBody>
        <PublicSite>
          <main id="content" tabIndex={-1} className="outline-none">
            {children}
          </main>
        </PublicSite>
        <PublicFooter
          footerData={footer}
          preview={preview}
          locale={locale}
          newsletterSlot={<NewsletterSubscribeForm />}
          livePages={await loadLivePages(locale)}
        />
      </PublicBody>
    </TranslationBundles>
  );
}
