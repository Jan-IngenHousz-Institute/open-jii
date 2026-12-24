"use client";

import {
  useContentfulInspectorMode,
  useContentfulLiveUpdates,
} from "@contentful/live-preview/react";
import Image from "next/image";
import Link from "next/link";
import React from "react";
import {
  isPageToCome,
  publicNavigationHref,
} from "~/components/navigation/public-navigation-links";

import type { FooterFieldsFragment, ButtonFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { cn } from "@repo/ui/lib/utils";

interface HomeFooterProps {
  footerData: FooterFieldsFragment;
  preview: boolean;
  locale: string;
  /** The launch pages that are live. Links to the others are left out. */
  livePages: readonly string[];
  // Optional app-owned slot (e.g. the newsletter subscribe form) rendered
  // inside the footer layout without touching the Contentful content model.
  newsletterSlot?: React.ReactNode;
}

const brandChromeLink =
  "rounded-sm transition-colors hover:text-brand-accent focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-accent";

export const HomeFooter: React.FC<HomeFooterProps> = ({
  footerData,
  preview,
  locale,
  livePages,
  newsletterSlot,
}) => {
  const liveFooter = useContentfulLiveUpdates<FooterFieldsFragment>(footerData, {
    skip: !preview,
    locale,
  });

  const currentFooter = liveFooter || footerData;

  const inspectorProps = useContentfulInspectorMode({
    entryId: currentFooter?.sys?.id,
    locale,
  });

  if (!currentFooter) return null;

  const menuButtons = currentFooter.menuButtonsCollection?.items ?? [];
  const supportButtons = currentFooter.supportButtonsCollection?.items ?? [];

  // Helper function to build href with locale
  const buildHref = (url: string): string => {
    if (url.startsWith("http")) return url;
    return locale ? `/${locale}${url}` : url;
  };

  // Render button list helper
  const renderButtonList = (buttons: (ButtonFieldsFragment | null)[]) => (
    <ul className="space-y-3 text-center text-sm md:text-left">
      {buttons.map((button, idx) => {
        if (!button?.label || !button.url) return null;
        if (isPageToCome(publicNavigationHref(button.url, locale) ?? "", livePages)) return null;

        return (
          <li
            key={`${button.url}-${idx}`}
            {...inspectorProps({ entryId: button.sys?.id, fieldId: "label" })}
          >
            <Link href={buildHref(button.url)} className={brandChromeLink}>
              {button.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );

  return (
    <footer className="bg-brand-chrome text-brand-chrome-foreground w-full py-12">
      <div className="mx-auto w-full max-w-7xl px-4">
        <div className="mb-8 flex flex-col gap-8 md:flex-row md:items-start md:justify-between">
          {/* Centred on a phone, left-aligned once the columns sit side by side:
              the link columns already did this and the brand block did not, so
              nothing in the footer shared an edge. */}
          <div className="flex flex-col items-center text-center md:items-start md:text-left">
            <Image
              src="/openJII_logo_RGB_horizontal_yellow_transparentBG.png"
              alt="openJII Logo"
              width={170}
              height={50}
              priority
              className="mb-3 h-12 w-auto"
            />
            <p className="mb-4 leading-relaxed" {...inspectorProps({ fieldId: "title" })}>
              {currentFooter.title}
            </p>
            <div className="flex items-center space-x-2">
              <span className="text-sm" {...inspectorProps({ fieldId: "badge" })}>
                {currentFooter.badge}
              </span>
            </div>
            {newsletterSlot && (
              <div id="newsletter" className="mt-6 w-full max-w-sm scroll-mt-20 text-left">
                {newsletterSlot}
              </div>
            )}
          </div>

          {/* Centered Menu and Support aligned right */}
          <div className="flex flex-col items-center gap-8 md:flex-row md:items-start md:gap-24">
            <div>
              <h4
                className="mb-2 text-center font-extrabold md:text-left"
                {...inspectorProps({ fieldId: "menuTitle" })}
              >
                {currentFooter.menuTitle}
              </h4>
              {renderButtonList(menuButtons)}
            </div>

            <div>
              <h4
                className="mb-2 text-center font-extrabold md:text-left"
                {...inspectorProps({ fieldId: "supportTitle" })}
              >
                {currentFooter.supportTitle}
              </h4>
              {renderButtonList(supportButtons)}
            </div>
          </div>
        </div>

        <div className="border-brand-chrome-border/40 w-full border-t pt-8 text-center">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
            <p className="text-sm" {...inspectorProps({ fieldId: "copyright" })}>
              {currentFooter.copyright}
            </p>
            <span className="hidden sm:inline">•</span>
            <Link href={buildHref("/releases")} className={cn(brandChromeLink, "text-sm")}>
              Releases
            </Link>
            <span className="hidden sm:inline">•</span>
            <Link href={buildHref("/cookie-settings")} className={cn(brandChromeLink, "text-sm")}>
              Cookie Settings
            </Link>
            <span className="hidden sm:inline">•</span>
            <Link
              href="https://github.com/Jan-IngenHousz-Institute/open-jii"
              target="_blank"
              rel="noopener noreferrer"
              className={cn(brandChromeLink, "flex items-center gap-2 text-sm")}
            >
              <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fillRule="evenodd"
                  d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                  clipRule="evenodd"
                />
              </svg>
              <span>GitHub</span>
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
};
