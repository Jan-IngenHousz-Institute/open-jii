import { locales } from "@repo/i18n/config";

const authPaths = new Set(["/login", "/register", "/oauth/consent"]);

function withoutLocale(pathname: string) {
  const prefix = locales.find((locale) => pathname.startsWith(`/${locale}/`));
  return prefix ? pathname.slice(prefix.length + 1) : pathname;
}

export function isAuthFlowPath(pathname: string) {
  return authPaths.has(withoutLocale(pathname).replace(/\/+$/, ""));
}

export function localizedAuthHref(url: URL, locale: string, depth = 2): string {
  const path = `/${locale}${withoutLocale(url.pathname)}`;
  const callback = url.searchParams.get("callbackUrl");
  if (
    !callback ||
    url.searchParams.has("sig") ||
    depth === 0 ||
    !URL.canParse(callback, url.origin)
  ) {
    return `${path}${url.search}${url.hash}`;
  }

  const returnUrl = new URL(callback, url.origin);
  if (returnUrl.origin !== url.origin || !isAuthFlowPath(returnUrl.pathname)) {
    return `${path}${url.search}${url.hash}`;
  }

  const query = new URLSearchParams(url.search);
  query.set("callbackUrl", localizedAuthHref(returnUrl, locale, depth - 1));
  return `${path}?${query}${url.hash}`;
}
