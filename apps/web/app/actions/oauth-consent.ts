import { headers } from "next/headers";
import { env } from "~/env";
import {
  getOAuthAppRedirectUri,
  matchesOAuthAppRedirect,
  offersOAuthWrites,
  providerUrl,
} from "~/lib/oauth-consent";

import { authClient } from "@repo/auth/client";
import { validApiScopes, withoutWrites } from "@repo/auth/mcp";
import { getAuthRedirectUrl } from "@repo/auth/redirects";
import type { Session } from "@repo/auth/types";
import { API_POLICY, API_READ, API_WRITE } from "@repo/mcp/tool-registry";

export async function getOAuthCookieSession(cookie: string): Promise<Session | null> {
  if (!cookie) return null;
  try {
    const { data } = await authClient.getSession({
      fetchOptions: { headers: { cookie }, cache: "no-store" },
    });
    return data;
  } catch {
    return null;
  }
}

export async function submitOAuthConsent(
  userId: string,
  query: string,
  accept: boolean,
  apiRead = false,
  apiWrite = false,
) {
  const cookie = (await headers()).get("cookie") ?? "";
  const session = await getOAuthCookieSession(cookie);
  if (session?.user.id !== userId) return { error: "accountChanged" } as const;

  const request = new URLSearchParams(query);
  const expected = getOAuthAppRedirectUri(request.get("redirect_uri"));
  if (!expected) return { error: "invalidRequest" } as const;

  const requested = request.get("scope")?.split(" ") ?? [];
  if (
    !validApiScopes(requested) ||
    (apiWrite && (!apiRead || !requested.includes(API_WRITE) || !(await offersOAuthWrites())))
  )
    return { error: "invalidRequest" } as const;
  const scope = requested.includes(API_READ)
    ? (apiWrite ? requested : withoutWrites(requested))
        .filter((permission) => permission !== API_READ || apiRead === true)
        .join(" ")
    : undefined;
  try {
    const response = await fetch(`${providerUrl}/consent`, {
      method: "POST",
      headers: {
        cookie,
        ...(accept && apiRead === true ? { "x-openjii-write-policy": String(API_POLICY) } : {}),
        origin: new URL(env.NEXT_PUBLIC_BASE_URL).origin,
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify({ accept, oauth_query: query, scope }),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      return { error: response.status === 400 ? "invalidRequest" : "submitFailed" } as const;
    }

    const data: unknown = await response.json();
    const url = getAuthRedirectUrl(data);
    if (url) {
      const destination = new URL(url);
      const code = destination.searchParams.get("code");
      const error = destination.searchParams.get("error");
      if (accept ? code && !error : !code && error === "access_denied") {
        if (!matchesOAuthAppRedirect(destination, expected, request.get("state"), accept)) {
          return { error: accept ? "submitFailed" : "invalidRequest" } as const;
        }

        return { url: destination.href };
      }
    }
    return { error: "submitFailed" } as const;
  } catch {
    return { error: "submitFailed" } as const;
  }
}
