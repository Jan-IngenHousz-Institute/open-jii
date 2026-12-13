import { contentSecurityPolicy } from "../src/common/http/content-security-policy.ts";
import { allowSearchIndexing, ROBOTS_HEADER } from "../src/lib/search-indexing.ts";

/** Final response policy, after Nitro's static rules and Start's handlers. */
export function applyResponseHeaders(response: Response, pathname: string) {
  const headers = response.headers;
  if (!allowSearchIndexing(process.env)) headers.set("X-Robots-Tag", ROBOTS_HEADER);
  // Errors outside Start and static files get a restrictive fallback. Preserve
  // Start's request nonce on streamed HTML and redirects.
  if (!headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", contentSecurityPolicy());
  }
  // Only successful, fingerprinted build files may keep Nitro's immutable policy.
  // A missing file can fall through to SSR; never cache that HTML or an error.
  const buildFile =
    /^\/_build\/[^/]+-[\w-]{8,}\.(js|css|woff2?|ttf|otf|png|jpe?g|gif|svg|webp|avif|ico)$/.test(
      pathname,
    ) &&
    response.status === 200 &&
    headers.has("etag") &&
    !headers.has("set-cookie") &&
    /^(text\/css|(?:text|application)\/javascript|font\/|image\/)/i.test(
      headers.get("content-type") ?? "",
    );
  headers.set("Cache-Control", buildFile ? "public, max-age=31536000, immutable" : "no-store");
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  // /scan also opens through client navigation. The initial document must allow
  // same-origin camera use; a later SPA route cannot loosen document permissions.
  headers.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  headers.set("X-Frame-Options", "DENY");
}
