import { headers } from "next/headers";
import { redirect } from "next/navigation";
import z from "zod";
import { getOAuthCookieSession, submitOAuthConsent } from "~/app/actions/oauth-consent";
import { AuthBackground } from "~/components/auth/auth-background";
import { loadAuthLook } from "~/components/auth/auth-photo";
import { OAuthConsentForm } from "~/components/auth/oauth-consent-form";
import { PublicAuthPage } from "~/components/auth/public-auth-page";
import { PublicNavbar } from "~/components/navigation/public-navbar";
import { env } from "~/env";
import {
  getOAuthConsentRequest,
  getVerifiedOAuthApp,
  offersOAuthWrites,
  previousWriteGrant,
} from "~/lib/oauth-consent";
import { hasOAuthRequestInParams } from "~/lib/oauth-request-url";
import type { SearchParamType, SearchParamsType } from "~/util/searchParams";

async function consentContent({
  locale,
  params,
}: {
  locale: string;
  params: Record<string, SearchParamType>;
}) {
  if (params.expired === "1") return <OAuthConsentForm error="expiredRequest" />;
  if (params.invalid === "1") return <OAuthConsentForm error="invalidRequest" />;

  const request = getOAuthConsentRequest(params);
  if (!request) return <OAuthConsentForm error="invalidRequest" />;
  if (request.expiresAt <= Date.now()) return <OAuthConsentForm error="expiredRequest" />;

  const cookie = (await headers()).get("cookie") ?? "";
  const session = await getOAuthCookieSession(cookie);
  if (!session?.user) redirect(`/${locale}/login?${request.query}`);

  const app = await getVerifiedOAuthApp(request.clientId, request.query, cookie);
  if ("error" in app) return <OAuthConsentForm error={app.error} />;

  if (!session.user.registered || !z.string().email().safeParse(session.user.email).success) {
    const destination = `/${locale}/oauth/consent?${request.query}`;
    const registration = new URLSearchParams({ callbackUrl: destination });
    redirect(`/${locale}/register?${registration}`);
  }

  const userId = session.user.id;
  const query = request.query;
  const grant = await previousWriteGrant(request.clientId, cookie, userId);
  if (grant?.error) return <OAuthConsentForm error={grant.error} />;
  const wantsApi = request.permissionKeys.includes("auth.consent.apiRead");
  const wantsWrites = request.permissionKeys.includes("auth.consent.apiWrite");
  // Approving a partial request can replace an existing grant and record a write refusal.
  const canApprove =
    grant !== null &&
    (!wantsApi || grant.offersApi) &&
    (!wantsWrites || (await offersOAuthWrites()));
  const submitAction = async (accept: boolean, apiRead: boolean, apiWrite: boolean) => {
    "use server";
    if (accept && !canApprove) return { error: "invalidRequest" } as const;
    return submitOAuthConsent(
      userId,
      query,
      accept,
      wantsApi && apiRead === true,
      wantsWrites && apiRead === true && apiWrite === true,
    );
  };

  return (
    <OAuthConsentForm
      key={`${userId}:${request.query}:${canApprove}`}
      app={{
        name: app.name,
        ...(canApprove ? grant : {}),
        email: session.user.email,
        clientHost: request.clientHost,
        redirectHost: request.redirectHost,
        localRedirect: request.localRedirect,
        permissionsUnavailable: !canApprove,
        permissionKeys: canApprove ? request.permissionKeys : [],
      }}
      submitAction={submitAction}
    />
  );
}

export default async function OAuthConsentPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: SearchParamsType;
}) {
  const { locale } = await params;
  const query = await searchParams;
  // Decided first: the request expires soon, and a redirect needs nothing from Contentful.
  const content = await consentContent({ locale, params: query });
  const { isLaunched, photo } = await loadAuthLook(locale);

  if (isLaunched) {
    return (
      <PublicAuthPage
        photo={photo}
        locale={locale}
        documentNavigation={hasOAuthRequestInParams(query, env.NEXT_PUBLIC_BASE_URL)}
        hasLanguages={false}
      >
        {content}
      </PublicAuthPage>
    );
  }

  return (
    <>
      <PublicNavbar isAuthPage locale={locale} searchParams={query} />
      <AuthBackground photo={photo} alt="" />
      <main className="relative z-10 flex min-h-[calc(100svh-4rem)] items-center justify-center px-4 py-8">
        {content}
      </main>
    </>
  );
}
