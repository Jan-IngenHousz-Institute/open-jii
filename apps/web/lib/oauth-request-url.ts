import type { SearchParamType } from "~/util/searchParams";

import { hasOAuthRequestMarkers } from "@repo/auth/redirects";
import { locales } from "@repo/i18n/config";

const authPaths = new Set(["/login", "/register", "/oauth/consent"]);
const documentRequests = new WeakMap<Document, boolean>();

function withoutLocale(pathname: string) {
  const prefix = locales.find((locale) => pathname.startsWith(`/${locale}/`));
  return prefix ? pathname.slice(prefix.length + 1) : pathname;
}

export function isAuthFlowPath(pathname: string) {
  return authPaths.has(withoutLocale(pathname).replace(/\/+$/, ""));
}

export function hasOAuthRequestInUrl(url: URL): boolean {
  const { searchParams } = url;
  if (hasOAuthRequestMarkers(searchParams)) return true;

  return searchParams.getAll("callbackUrl").some((callback) => {
    if (!callback || !URL.canParse(callback, url.origin)) return false;
    return hasOAuthRequestInUrl(new URL(callback, url.origin));
  });
}

export function isOAuthRequestDocument() {
  const cached = documentRequests.get(document);
  if (cached !== undefined) return cached;

  const navigation = performance.getEntriesByType("navigation").at(0);
  const hasRequest = hasOAuthRequestInUrl(new URL(navigation?.name ?? window.location.href));
  documentRequests.set(document, hasRequest);
  return hasRequest;
}

export function hasOAuthRequestInParams(params: Record<string, SearchParamType>, baseUrl: string) {
  const url = new URL(baseUrl);
  for (const [key, values] of Object.entries(params)) {
    for (const value of [values].flat()) {
      if (value !== undefined) url.searchParams.append(key, value);
    }
  }
  return hasOAuthRequestInUrl(url);
}
