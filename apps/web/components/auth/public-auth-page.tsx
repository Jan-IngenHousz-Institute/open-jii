import { PublicSite } from "@/components/public-site/public-site";
import { PublicThemeToggle } from "@/components/public-site/public-theme-toggle";
import { experimentDestination } from "@/lib/featured-experiments";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import initTranslations from "@repo/i18n/server";

import { AuthLanguageSwitcher } from "./auth-language-switcher";
import type { AuthPhoto } from "./auth-photo";
import "./public-auth-page.css";
import { PublicAuthPhoto, PublicAuthScreen, PublicAuthStep } from "./public-auth-steps";

interface PublicAuthPageProps {
  photo: AuthPhoto;
  locale: string;
  /** Leaves by a full page load, which ends the request of an app that waits for this sign-in. */
  documentNavigation?: boolean;
  /** Another language is another address, and an app signs its request for one address only. */
  hasLanguages?: boolean;
  /** Where the visitor goes after signing in. The page may say what waits there, never the address. */
  callback?: string;
  /** The form or message, which this restyles and never replaces. */
  children: ReactNode;
}

/** A sign-in page in the public look: the form on one side, a photo on the other. */
export async function PublicAuthPage({
  photo,
  locale,
  documentNavigation = false,
  hasLanguages = !documentNavigation,
  callback,
  children,
}: PublicAuthPageProps) {
  const { t } = await initTranslations({ locale, namespaces: ["common", "publicNavigation"] });
  const destination = experimentDestination(callback);
  const HomeLink = documentNavigation ? "a" : Link;

  return (
    <PublicAuthScreen>
      <PublicSite>
        <main className="grid min-h-svh grid-rows-[clamp(150px,26vh,240px)_1fr] min-[900px]:grid-cols-[minmax(460px,5fr)_7fr] min-[900px]:grid-rows-none">
          <div className="min-[900px]:sticky min-[900px]:top-0 min-[900px]:order-2 min-[900px]:h-svh">
            <div className="relative h-full">
              <PublicAuthPhoto photo={photo} />
            </div>
          </div>
          <div className="bg-card flex min-w-0 flex-col gap-8 px-[var(--public-gutter)] py-7 min-[900px]:px-[clamp(32px,5vw,72px)] min-[900px]:py-8">
            <div className="flex items-center justify-between gap-4">
              <HomeLink
                href={`/${locale}`}
                aria-label={t("header.home", { ns: "publicNavigation" })}
              >
                <Image
                  src="/openJII_logo_RGB_horizontal_green_yellow_trimmed.svg"
                  alt=""
                  width={138}
                  height={41}
                  className="h-auto w-[138px] dark:hidden"
                />
                <Image
                  src="/openJII_logo_RGB_horizontal_yellow_transparentBG.png"
                  alt=""
                  width={138}
                  height={41}
                  className="hidden h-auto w-[138px] dark:block"
                />
              </HomeLink>
              <div className="flex items-center gap-2">
                {hasLanguages && <AuthLanguageSwitcher locale={locale} />}
                <PublicThemeToggle className="text-primary -mr-3 size-11" />
              </div>
            </div>
            <div className="my-auto w-full max-w-[440px]">
              {/* Outside the form, so that it stays when the form turns to the emailed code. */}
              {destination && (
                <p className="mb-4">{t(`signIn.${destination}`, { ns: "publicNavigation" })}</p>
              )}
              <PublicAuthStep>{children}</PublicAuthStep>
            </div>
            <p className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-base">
              {t("auth.poweredBy")}
              <a href="https://www.jan-ingenhousz-institute.org/">
                <Image
                  src="/jan-ingenhousz-institute-logo-header-light.svg"
                  alt="Jan IngenHousz Institute"
                  width={140}
                  height={28}
                  // The file is white, for dark backgrounds.
                  className="h-6 w-auto brightness-0 dark:brightness-100"
                />
              </a>
            </p>
          </div>
        </main>
      </PublicSite>
    </PublicAuthScreen>
  );
}
