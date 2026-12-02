import { headers } from "next/headers";
import { env } from "~/env";
import { providerUrl } from "~/lib/oauth-consent";

import { getAuthRedirectUrl } from "@repo/auth/redirects";

import { auth } from "./auth";

export async function submitOAuthConsent(userId: string, query: string, accept: boolean) {
  const session = await auth();
  if (session?.user?.id !== userId) return { error: "accountChanged" } as const;

  const cookie = (await headers()).get("cookie") ?? "";
  try {
    const response = await fetch(`${providerUrl}/consent`, {
      method: "POST",
      headers: {
        cookie,
        origin: new URL(env.NEXT_PUBLIC_BASE_URL).origin,
        "content-type": "application/json",
      },
      body: JSON.stringify({ accept, oauth_query: query }),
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
        return { url: destination.href };
      }
    }
    return { error: "submitFailed" } as const;
  } catch {
    return { error: "submitFailed" } as const;
  }
}
