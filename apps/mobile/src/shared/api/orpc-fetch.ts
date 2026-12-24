import { getSessionToken, hasSessionToken } from "~/shared/api/session-cookie";

// Auth seam, injected by shared/composition/auth-wiring.ts at module load so
// shared/api carries no dependency on the auth feature.
export interface AuthRefreshHandler {
  getCookie(): Promise<string | null | undefined>;
  hasCachedSession(): boolean;
  refreshSession(): Promise<boolean>;
  signOut(): Promise<void>;
}

let authHandler: AuthRefreshHandler | null = null;

export function configureAuthRefresh(handler: AuthRefreshHandler): void {
  authHandler = handler;
}

// Without this, fetch hangs at the platform default whenever the backend is
// unreachable (Wi-Fi-without-internet, captive portal, sleeping device). 10s is
// generous for most calls and fails fast otherwise; one the server may take longer
// over brings its own limit.
export const FETCH_TIMEOUT_MS = 10_000;

const SAFE_METHODS = new Set(["GET", "HEAD"]);

// oRPC builds the Request; this wrapper mirrors the previous ts-rest fetcher:
// inject the session cookie, enforce the timeout, forward upstream aborts
// (React Query unmount), and retry once after a single-flight session refresh
// on 401.
export async function orpcFetch(
  request: Request,
  init: RequestInit | undefined,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const cookie = authHandler?.getCookie();
  const send = async (
    pendingCookie: Promise<string | null | undefined> | string | null | undefined,
  ) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    const upstream = init?.signal ?? request.signal;
    if (upstream) {
      if (upstream.aborted) controller.abort();
      else upstream.addEventListener("abort", () => controller.abort(), { once: true });
    }

    const aborted = new Promise<undefined>((resolve) => {
      if (controller.signal.aborted) resolve(undefined);
      else controller.signal.addEventListener("abort", () => resolve(undefined), { once: true });
    });

    try {
      // An abort or timeout during the cookie read still reaches fetch, which rejects an
      // aborted signal without sending the request.
      const requestCookie = await Promise.race([pendingCookie, aborted]);
      const headers = new Headers(request.headers);
      if (requestCookie) {
        headers.set("Cookie", requestCookie);
      }

      // React Native's Request can drop redirect, so pass it directly on every send.
      return await fetch(request.clone(), {
        signal: controller.signal,
        headers,
        redirect: "manual",
      });
    } finally {
      clearTimeout(timeoutId);
    }
  };

  let result = await send(cookie);

  // On 401, try a single-flight session re-validation before giving up.
  if (result.status === 401 && authHandler) {
    const handler = authHandler;
    const sentToken = getSessionToken(await cookie);
    // A 401 for a session that has since been replaced says nothing about the
    // current one. Better Auth keeps the token when getSession slides it.
    const sentCurrentSession = async () => getSessionToken(await handler.getCookie()) === sentToken;
    if (sentToken) {
      if (!(await sentCurrentSession())) return result;
      if (await handler.refreshSession()) {
        // Check and send one read, so a session that replaces this one in between
        // never receives the request.
        const retryCookie = await handler.getCookie();
        if (getSessionToken(retryCookie) === sentToken) {
          result = await send(retryCookie);
        }
      }
      if (result.status === 401 && (await sentCurrentSession())) {
        await handler.signOut();
      }
    } else {
      const currentCookie = await handler.getCookie();
      if (hasSessionToken(currentCookie)) {
        // Sent before a sign-in stored its token. Only a read is replayed under the
        // new session; a write was meant for whoever the app showed when it started.
        if (SAFE_METHODS.has(request.method)) {
          result = await send(currentCookie);
        }
      } else if (handler.hasCachedSession()) {
        // Signing out with no session would wipe an OAuth sign-in in progress, but
        // a cached session whose cookie has expired must still be cleared.
        await handler.signOut();
      }
    }
  }

  return result;
}
