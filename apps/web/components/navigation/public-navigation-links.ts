import { env } from "~/env";

import { isKnownLocale } from "@repo/i18n/config";

export interface PublicNavigationLink {
  id: string;
  label: string;
  href: string;
}

/**
 * Whether a full address leads to this site: to the live one, with or without www, or to the one
 * this copy of it runs on. The docs, the status page and every other site are not this one.
 */
const isOwnSite = ({ hostname, origin }: URL) =>
  /^(www\.)?openjii\.org$/.test(hostname) || origin === new URL(env.NEXT_PUBLIC_BASE_URL).origin;

/** Where an editor's address leads. One of this site is given without its origin. */
export function publicNavigationHref(value: string, locale: string): string | null {
  let url = value.trim();
  if (!url || [...url].some((character) => character.charCodeAt(0) <= 32 || character === "\\"))
    return null;

  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      if (parsed.username || parsed.password) return null;
      if (!isOwnSite(parsed)) return parsed.href;
      url = parsed.pathname.replace(/^\/+/, "/") + parsed.search + parsed.hash;
    } catch {
      return null;
    }
  }

  if (!url.startsWith("/") || url.startsWith("//")) return null;
  const parsed = new URL(url, "https://openjii.org");
  const firstSegment = parsed.pathname.split("/")[1];
  const path = isKnownLocale(firstSegment)
    ? parsed.pathname
    : `/${locale}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  return `${path}${parsed.search}${parsed.hash}`;
}

/**
 * Editors write the address of the live docs. The header and footer lead to the docs of the same
 * environment, so that a preview does not send its visitors to the live ones.
 */
export const withOwnDocs = (href: string) =>
  href.replace(
    /^https:\/\/docs\.openjii\.org(?=[/?#]|$)/,
    env.NEXT_PUBLIC_DOCS_URL.replace(/\/+$/, ""),
  );

/** Whether an address leads to the Product page, which exists only once its entry is published. */
export const isProductPageHref = (href: string) =>
  /^\/[^/]+\/product\/?$/.test(href.split(/[?#]/, 1)[0]);

const LAUNCH_PAGES = ["/product", "/plots", "/assistant"];

/** Whether an address leads to a page that comes with the launch and is not among the live ones. */
export function isPageToCome(href: string, livePages: readonly string[]) {
  const page = /^\/[^/]+(\/[^/]+)\/?$/.exec(href.split(/[?#]/, 1)[0])?.[1];
  return page !== undefined && LAUNCH_PAGES.includes(page) && !livePages.includes(page);
}

export function isPublicNavigationLinkActive(href: string, pathname: string, locale: string) {
  if (!href.startsWith("/") || href.includes("#")) return false;
  const path = href.split("?")[0].replace(/\/$/, "");
  const current = pathname.replace(/\/$/, "");
  if (path === `/${locale}`) return current === path;
  if (path === `/${locale}/platform`) {
    const authRoutes = ["login", "login-error", "register", "verify-request"];
    if (authRoutes.some((route) => current === `/${locale}/${route}`)) return true;
    if (current === "/api/auth/verify-request") return true;
  }
  return current === path || current.startsWith(`${path}/`);
}

/**
 * Which one of a menu's links stands for the page being read. `/blog` and `/blog/a-post` both match
 * the post: the exact address wins, then the longest, then the first.
 */
export function currentPublicNavigationIndex(
  links: Pick<PublicNavigationLink, "href">[],
  pathname: string,
  locale: string,
) {
  const lengthOf = (href: string) => href.split("?")[0].replace(/\/$/, "").length;
  let current = -1;
  links.forEach(({ href }, index) => {
    if (!isPublicNavigationLinkActive(href, pathname, locale)) return;
    if (current < 0 || lengthOf(href) > lengthOf(links[current].href)) current = index;
  });
  return current;
}
