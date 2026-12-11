import { isSafeUrlScheme } from "@better-auth/core/utils/url";

// Dev and local session cookies never reach production Lab, so they return to a local instance.
const siblingAppOrigins: Record<string, readonly string[]> = {
  prod: ["https://lab.openjii.org"],
  dev: ["http://localhost:3100"],
  local: ["http://localhost:3100"],
};

export function getSiblingAppOrigins(environment: string): readonly string[] {
  return siblingAppOrigins[environment] ?? [];
}

export function resolveAuthCallback(
  callbackUrl: string | undefined,
  { baseUrl, environment }: { baseUrl: string; environment: string },
): string {
  const fallback = "/platform";
  if (!callbackUrl || callbackUrl.includes("\\")) return fallback;
  if ([...callbackUrl].some((char) => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127)) {
    return fallback;
  }
  if (callbackUrl.startsWith("//")) return fallback;

  try {
    const base = new URL(baseUrl);
    const url = new URL(callbackUrl, base);
    if (url.username || url.password) return fallback;
    if (!["http:", "https:"].includes(url.protocol)) return fallback;
    if (url.origin !== base.origin && !getSiblingAppOrigins(environment).includes(url.origin)) {
      return fallback;
    }
    if (url.origin === base.origin && url.pathname.startsWith("//")) return fallback;
    if (callbackUrl.startsWith("/")) {
      return `${url.pathname}${url.search}${url.hash}`;
    }
    if (!/^https?:\/\//i.test(callbackUrl)) return fallback;
    return url.href;
  } catch {
    return fallback;
  }
}
export function hasOAuthRequestMarkers(query: URLSearchParams) {
  return query.has("sig") && query.has("ba_param");
}

export function getAuthRedirectUrl(data: unknown): string | undefined {
  if (!data || typeof data !== "object" || !("redirect" in data) || !data.redirect) return;
  if (!("url" in data) || typeof data.url !== "string" || !data.url.trim()) return;

  if (!isSafeUrlScheme(data.url)) return;
  return data.url;
}
