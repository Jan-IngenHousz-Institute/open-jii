"use client";

import { LanguageSwitcher } from "@/components/language-switcher";
import { CurrentPageMark } from "@/components/public-site/page-transition";
import { PublicSite } from "@/components/public-site/public-site";
import { PublicThemeToggle } from "@/components/public-site/public-theme-toggle";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useTranslation } from "@repo/i18n";
import { PublicHeader } from "@repo/ui/components/public-site/public-header";
import { cn } from "@repo/ui/lib/utils";

import { currentPublicNavigationIndex } from "../public-navigation-links";
import type { PublicNavigationLink } from "../public-navigation-links";
import { AccountIdentity, AccountMenu } from "./account-menu";
import { useVisitor } from "./use-visitor";

const COVERED = ".public-site > main, .public-site > footer, .public-cookie";
const accountLinkClass =
  "flex min-h-11 items-center underline underline-offset-4 rounded-sm focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-(--header-mark)";

interface HeaderBarProps {
  locale: string;
  links: PublicNavigationLink[];
}

/** The shared header with what only the website knows: its words, its links and who is signed in. */
export function HeaderBar({ locale, links }: HeaderBarProps) {
  const { t } = useTranslation();
  const { t: tNavigation } = useTranslation("publicNavigation");
  const pathname = usePathname();
  const visitor = useVisitor();

  const platformHref = `/${locale}/platform`;
  const loginHref = `/${locale}/login`;
  // A signed-in visitor has the platform as the gold button, so the list does not repeat it.
  const shown = links
    .filter(({ href }) => !visitor || href !== platformHref)
    .map((link, index, all) => ({
      ...link,
      current:
        index === currentPublicNavigationIndex(all, pathname, locale)
          ? ("page" as const)
          : undefined,
    }));

  return (
    <PublicSite>
      <PublicHeader
        home={{
          href: `/${locale}`,
          label: tNavigation("header.home"),
          logo: "/openJII_logo_RGB_horizontal_yellow_transparentBG.png",
          logoOnPage: "/openJII_logo_RGB_horizontal_green_yellow_trimmed.svg",
        }}
        links={shown}
        action={
          visitor
            ? { href: platformHref, label: tNavigation("header.platform") }
            : {
                href: loginHref,
                label: tNavigation("header.signUp"),
                shortLabel: tNavigation("header.signUpShort"),
                // The prerendered page has no slash at its end, but `/` leads to `/en-US/`.
                isInOpening: pathname.replace(/\/$/, "") === `/${locale}`,
              }
        }
        logIn={visitor ? undefined : { href: loginHref, label: tNavigation("header.logIn") }}
        account={
          visitor
            ? {
                bar: <AccountMenu visitor={visitor} locale={locale} />,
                menu: (
                  <>
                    <AccountIdentity visitor={visitor} className="text-base" />
                    <div className="mt-2 flex gap-6">
                      <Link href={`${platformHref}/account`} className={accountLinkClass}>
                        {t("auth.account")}
                      </Link>
                      <button
                        type="button"
                        onClick={visitor.signOut}
                        disabled={visitor.isSigningOut}
                        className={cn(accountLinkClass, "cursor-pointer")}
                      >
                        {t("auth.signOut")}
                      </button>
                    </div>
                  </>
                ),
              }
            : undefined
        }
        language={<LanguageSwitcher locale={locale} />}
        themeToggle={(className) => <PublicThemeToggle className={className} />}
        currentMark={<CurrentPageMark />}
        labels={{
          main: tNavigation("header.main"),
          menu: tNavigation("header.menu"),
          close: tNavigation("header.close"),
          skip: tNavigation("header.skip"),
        }}
        covers={COVERED}
      />
    </PublicSite>
  );
}
