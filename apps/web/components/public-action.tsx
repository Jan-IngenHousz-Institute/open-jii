import type { ReactNode } from "react";

import initTranslations from "@repo/i18n/server";

import { ActionFrame } from "./action-frame";
import { isPublicSiteLaunched } from "./cms/public-home/load-public-home";

// A QR code or an email can be someone's first visit. Keep the header independent
// of the CMS navigation, visitor lookup and newsletter form on the reading pages.
export async function ActionLayout({ locale, children }: { locale: string; children: ReactNode }) {
  if (!(await isPublicSiteLaunched(locale))) {
    return (
      <main className="flex min-h-screen w-full items-center justify-center px-4 py-12">
        <div className="w-full max-w-md">{children}</div>
      </main>
    );
  }
  const { t } = await initTranslations({ locale, namespaces: ["common"] });
  return (
    <ActionFrame locale={locale} logo={t("navigation.openJII")}>
      {children}
    </ActionFrame>
  );
}
