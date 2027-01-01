"use client";

import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import "../../styles/public-chrome.css";
import { GoldLink } from "./gold-link";
import { PhoneMenu } from "./phone-menu";

const focusClass =
  "rounded-sm focus-visible:outline-[3px] focus-visible:outline-offset-[3px] focus-visible:outline-(--header-mark)";
const barLinkClass = cn(
  "border-b-2 border-transparent pb-2 pt-2.5 hover:border-(--header-mark)",
  focusClass,
);
const rowClass = cn(
  "flex min-h-[clamp(60px,9.6svh,92px)] items-center text-[clamp(44px,12.3vw,48px)] font-bold leading-none tracking-tight",
  focusClass,
);

/** Where an entry of the phone menu stands in the order they come in. */
declare module "react" {
  interface CSSProperties {
    "--entry"?: number;
  }
}

interface HeaderLink {
  href: string;
  label: string;
}

export interface PublicHeaderProps {
  /**
   * The logo in gold on a clear ground, and where it leads. `logoOnPage` is the one that can be read
   * on a light page, for openings without a picture.
   */
  home: HeaderLink & { logo: string; logoOnPage?: string };
  /** `current` is "page" for the page itself and "true" for one inside the part it leads to. */
  links: (HeaderLink & { id: string; current?: "page" | "true" })[];
  /**
   * The gold button. `shortLabel` stands beside the button of the phone menu, unless the page has
   * the same button in its opening. Then a phone shows it in the menu alone.
   */
  action: HeaderLink & { shortLabel?: string; isInOpening?: boolean };
  /** Left out for someone who is signed in. */
  logIn?: HeaderLink;
  /** What a signed-in visitor can do, in the wide header and in the phone menu. */
  account?: { bar: ReactNode; menu: ReactNode };
  language?: ReactNode;
  themeToggle: (className: string) => ReactNode;
  /** The line under the current link, where a site moves it from one link to the next. */
  currentMark?: ReactNode;
  /** With `skip`, the first link of the page leads past the header, to the element `#content`. */
  labels: { main: string; menu: string; close: string; skip?: string };
  /** What the open phone menu covers, as a selector. */
  covers: string;
}

/** The header of the public website and of the documentation. Each passes in what only it knows. */
export function PublicHeader({
  home,
  links,
  action,
  logIn,
  account,
  language,
  themeToggle,
  currentMark = (
    <span aria-hidden className="bg-(--header-mark) absolute inset-x-0 -bottom-0.5 h-0.5" />
  ),
  labels,
  covers,
}: PublicHeaderProps) {
  const goldLink = (className: string, label = action.label) => (
    <GoldLink
      href={action.href}
      className={cn("focus-visible:outline-(--header-mark) min-h-11", className)}
    >
      {label}
    </GoldLink>
  );

  return (
    <header className="public-header">
      <div className="public-header-row public-wrap flex min-h-[var(--public-header)] items-center gap-3.5 min-[1000px]:gap-6">
        {/* In the row, so that the open phone menu hides it with the rest. */}
        {labels.skip && (
          <a
            href="#content"
            className="bg-brand-accent text-brand-chrome focus-visible:outline-(--header-mark) sr-only rounded-lg font-semibold focus-visible:not-sr-only focus-visible:absolute focus-visible:left-3 focus-visible:top-3 focus-visible:z-10 focus-visible:px-[18px] focus-visible:py-2.5 focus-visible:outline-[3px] focus-visible:outline-offset-[3px]"
          >
            {labels.skip}
          </a>
        )}
        <Link
          href={home.href}
          className={cn(
            "public-header-logo shrink-0 max-[1000px]:mr-auto min-[1000px]:mr-2",
            focusClass,
          )}
        >
          <Image
            src={home.logo}
            alt={home.label}
            width={128}
            height={38}
            loading="eager"
            className={cn(
              "h-auto w-[108px] min-[1000px]:w-32",
              home.logoOnPage && "public-header-gold-logo",
            )}
          />
          {home.logoOnPage && (
            <Image
              src={home.logoOnPage}
              alt=""
              width={128}
              height={38}
              loading="eager"
              className="public-header-page-logo h-auto w-[108px] min-[1000px]:w-32"
            />
          )}
        </Link>

        <nav
          aria-label={labels.main}
          className="flex flex-1 items-center justify-between gap-6 max-[1000px]:hidden"
        >
          <ul className="flex flex-wrap gap-x-[clamp(16px,2.2vw,30px)]">
            {links.map(({ id, href, label, current }) => (
              <li key={id}>
                <Link
                  href={href}
                  aria-current={current}
                  className={cn("relative block", barLinkClass)}
                >
                  {label}
                  {current && currentMark}
                </Link>
              </li>
            ))}
          </ul>
          <div className="flex shrink-0 items-center gap-x-[clamp(12px,1.8vw,24px)]">
            {language}
            {themeToggle(cn("size-11 hover:text-(--header-mark)", focusClass))}
            {logIn && (
              <Link href={logIn.href} className={barLinkClass}>
                {logIn.label}
              </Link>
            )}
            {goldLink("px-[18px]")}
            {account?.bar}
          </div>
        </nav>

        {!action.isInOpening &&
          goldLink(
            "px-[13px] text-[1.0625rem] max-[360px]:hidden min-[1000px]:hidden",
            action.shortLabel,
          )}
        <PhoneMenu labels={labels} covers={covers} className="min-[1000px]:hidden">
          <nav
            aria-label={labels.main}
            className="public-wrap flex min-h-full flex-col pb-[max(22px,env(safe-area-inset-bottom))] pt-3"
          >
            <ul className="mb-6 gap-x-8 [@media(max-height:480px)]:grid [@media(max-height:480px)]:grid-cols-2">
              {links.map(({ id, href, label, current }, index) => (
                <li key={id} className="public-menu-entry" style={{ "--entry": index }}>
                  <Link href={href} aria-current={current} className={rowClass}>
                    <span className={current && "border-brand-accent border-b-[3px] pb-2"}>
                      {label}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div
              className="public-menu-entry mt-auto grid gap-4"
              style={{ "--entry": links.length }}
            >
              {account && <div className="public-menu-account">{account.menu}</div>}
              {/* Longer words than the English ones put the sign-up button on a line of its own. */}
              <div className="flex max-w-[480px] flex-wrap gap-2 min-[360px]:gap-2.5">
                {goldLink("min-h-[52px] flex-1 px-3")}
                <div
                  className={cn("flex items-center gap-2 min-[360px]:gap-2.5", logIn && "flex-1")}
                >
                  {logIn && (
                    <Link
                      href={logIn.href}
                      className={cn(
                        "border-brand-chrome-foreground/70 grid min-h-[52px] flex-1 place-items-center whitespace-nowrap rounded-lg border-2 px-3 font-semibold",
                        "bg-brand-chrome",
                        focusClass,
                      )}
                    >
                      {logIn.label}
                    </Link>
                  )}
                  {language}
                  {themeToggle(
                    cn(
                      "hover:text-brand-accent size-11 shrink-0 min-[360px]:size-[52px] [&_svg]:size-6",
                      focusClass,
                    ),
                  )}
                </div>
              </div>
            </div>
          </nav>
        </PhoneMenu>
      </div>
    </header>
  );
}
