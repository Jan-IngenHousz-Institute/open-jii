"use client";

import {
  isPageToCome,
  publicNavigationHref,
  withOwnDocs,
} from "@/components/navigation/public-navigation-links";
import { PublicSite } from "@/components/public-site/public-site";
import {
  useContentfulInspectorMode,
  useContentfulLiveUpdates,
} from "@contentful/live-preview/react";
import Link from "next/link";
import type { ReactNode } from "react";

import { useSession } from "@repo/auth/client";
import type { ButtonFieldsFragment, FooterFieldsFragment } from "@repo/cms/lib/__generated/sdk";
import { useTranslation } from "@repo/i18n";
import {
  footerLinkClass,
  PublicFooter as SharedFooter,
} from "@repo/ui/components/public-site/public-footer";
import { cn } from "@repo/ui/lib/utils";

// The newsletter form is shared with the footer before this one, so its sizes are set from here.
const newsletterClass = cn(
  "[&_h4]:mb-2 [&_h4]:text-[1.1875rem] [&_h4]:font-semibold [&_h4]:leading-tight",
  "[&_p]:text-[1.0625rem] [&_p]:leading-[1.4] [&_:is(input,button)]:h-12 [&_:is(input,button)]:rounded-lg [&_:is(input,button)]:text-base",
  "[&_button]:px-[22px]",
  "[&_:is(input,button):focus-visible]:outline-[3px] [&_:is(input,button):focus-visible]:outline-offset-[3px] [&_:is(input,button):focus-visible]:outline-solid [&_:is(input,button):focus-visible]:outline-brand-accent",
);

interface PublicFooterProps {
  footerData: FooterFieldsFragment | null | undefined;
  preview: boolean;
  locale: string;
  newsletterSlot?: ReactNode;
  /** The launch pages that are live. The editors' links to the others are left out. */
  livePages: readonly string[];
}

/**
 * The footer of the public pages. Its links come from Contentful, its own words from the
 * `publicNavigation` namespace.
 */
export function PublicFooter({
  footerData,
  preview,
  locale,
  newsletterSlot,
  livePages,
}: PublicFooterProps) {
  const { t } = useTranslation("publicNavigation");
  const { data: session } = useSession();
  const footer = useContentfulLiveUpdates(footerData, { skip: !preview, locale });
  const inspectorProps = useContentfulInspectorMode({ entryId: footer?.sys.id, locale });

  const list = (
    id: "menuTitle" | "supportTitle",
    buttons: (ButtonFieldsFragment | null)[] = [],
    own: { id: string; label: string; href: string }[] = [],
  ) => ({
    id,
    title: footer?.[id]
      ? { text: footer[id], attributes: inspectorProps({ fieldId: id }) }
      : undefined,
    entries: [
      ...buttons.flatMap((button) => {
        const label = button?.label?.trim();
        if (!button || !label) return [];
        // The contact address is a button without a destination. It is still worth reading.
        const href = footerHref(button.url, locale);
        if (href && isPageToCome(href, livePages)) return [];
        const attributes = inspectorProps({ entryId: button.sys.id, fieldId: "label" });
        return [{ id: button.sys.id, label, href, attributes }];
      }),
      ...own,
    ],
  });

  // Not an editor's button, because it comes and goes with the page's release switch.
  const assistant = { id: "assistant", label: t("footer.assistant"), href: `/${locale}/assistant` };

  return (
    <PublicSite>
      <SharedFooter
        logo="/openJII_logo_RGB_horizontal_yellow_transparentBG.png"
        about={
          footer?.title
            ? { text: footer.title, attributes: inspectorProps({ fieldId: "title" }) }
            : undefined
        }
        action={session?.user ? undefined : { href: `/${locale}/login`, label: t("header.signUp") }}
        lists={[
          list(
            "menuTitle",
            footer?.menuButtonsCollection?.items,
            livePages.includes("/assistant") ? [assistant] : [],
          ),
          list("supportTitle", footer?.supportButtonsCollection?.items),
        ]}
        linksLabel={t("footer.links")}
        newsletter={
          newsletterSlot && (
            <div id="newsletter" className={newsletterClass}>
              {newsletterSlot}
            </div>
          )
        }
        copyright={
          footer?.copyright
            ? { text: footer.copyright, attributes: inspectorProps({ fieldId: "copyright" }) }
            : undefined
        }
        smallLinks={
          <>
            <Link href={`/${locale}/releases`} className={footerLinkClass}>
              {t("footer.releases")}
            </Link>
            <Link href={`/${locale}/cookie-settings`} className={footerLinkClass}>
              {t("footer.cookieSettings")}
            </Link>
            <a
              href="https://github.com/Jan-IngenHousz-Institute/open-jii"
              target="_blank"
              rel="noopener noreferrer"
              className={footerLinkClass}
            >
              GitHub
            </a>
          </>
        }
      />
    </PublicSite>
  );
}

function footerHref(url: string | null | undefined, locale: string) {
  const value = url?.trim() ?? "";
  if (/^mailto:[^\s@]+@[^\s@]+$/i.test(value)) return value;
  const href = publicNavigationHref(value, locale);
  return href && withOwnDocs(href);
}
