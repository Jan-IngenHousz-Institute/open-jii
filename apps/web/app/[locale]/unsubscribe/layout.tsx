import { ActionLayout } from "@/components/public-action";
import { TranslationBundles } from "@/components/translation-bundles";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { loadNamespaceBundles } from "@repo/i18n/server";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/** Outside `(info)` and `(auth)`, like the join landing: the reader arrives from an email, signed out. */
export default async function UnsubscribeLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const [bundles, content] = await Promise.all([
    loadNamespaceBundles(locale, ["notifications"]),
    ActionLayout({ locale, children }),
  ]);

  return <TranslationBundles resources={bundles}>{content}</TranslationBundles>;
}
