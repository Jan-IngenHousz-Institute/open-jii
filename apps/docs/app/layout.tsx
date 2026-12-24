import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { LOG_IN, SITE_HOME, SITE_LINKS } from "@/lib/site-links";
import { SITE_URL } from "@/lib/site-url";
import { RootProvider } from "fumadocs-ui/provider/next";
import type { Metadata } from "next";
import type { ReactNode } from "react";

import { inter } from "@repo/theme/fonts/inter";
import { jetbrainsMono } from "@repo/theme/fonts/jetbrains-mono";
import { ThemeHandover } from "@repo/ui/components/public-site/theme-handover";

import "./global.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    template: "%s | openJII Docs",
    default: "openJII Docs",
  },
  description:
    "Documentation for the openJII platform: guides for researchers, developer references, and API contracts.",
  icons: {
    icon: "/favicon.ico",
  },
  openGraph: {
    title: "openJII Docs",
    description: "Open science for photosynthesis research. Measure, analyze, and share your data.",
    siteName: "openJII Docs",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "openJII Docs",
    description: "Open science for photosynthesis research. Measure, analyze, and share your data.",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className="flex min-h-screen flex-col">
        <ThemeHandover from={[SITE_HOME]} to={[SITE_HOME]} />
        <RootProvider search={{ options: { type: "static" } }}>
          <div className="public-site">
            <SiteHeader home={SITE_HOME} links={SITE_LINKS} logIn={LOG_IN} />
          </div>
          <div className="docs-page">{children}</div>
          <div className="public-site">
            <SiteFooter />
          </div>
        </RootProvider>
      </body>
    </html>
  );
}
