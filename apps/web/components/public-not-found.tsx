import type { ReactNode } from "react";

import { defaultLocale } from "@repo/i18n/config";

import { ActionFrame } from "./action-frame";
import { TranslationsProvider } from "./translations-provider";

export interface NotFoundProps {
  children: ReactNode;
  logo: string;
  labels: { switchToLightMode: string; switchToDarkMode: string };
}
export default function PublicNotFound({ children, logo, labels }: NotFoundProps) {
  return (
    <TranslationsProvider
      locale={defaultLocale}
      resources={{ [defaultLocale]: { common: { common: labels } } }}
    >
      <ActionFrame locale={defaultLocale} logo={logo}>
        {children}
      </ActionFrame>
    </TranslationsProvider>
  );
}
