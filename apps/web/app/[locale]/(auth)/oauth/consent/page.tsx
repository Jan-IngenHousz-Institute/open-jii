import { headers } from "next/headers";
import { redirect } from "next/navigation";
import z from "zod";
import { getOAuthCookieSession, submitOAuthConsent } from "~/app/actions/oauth-consent";
import { AuthBackground } from "~/components/auth/auth-background";
import { OAuthConsentForm } from "~/components/auth/oauth-consent-form";
import { PublicNavbar } from "~/components/navigation/public-navbar";
import {
  getOAuthConsentRequest,
  getVerifiedOAuthApp,
  offersOAuthWrites,
  previousWriteGrant,
} from "~/lib/oauth-consent";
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
  const hadWriteGrant = await previousWriteGrant(request.clientId, cookie, userId);
  if (hadWriteGrant === null) return <OAuthConsentForm error="appUnavailable" />;
  const canOfferWrites =
    request.permissionKeys.includes("auth.consent.write") && (await offersOAuthWrites());
  const submitAction = async (accept: boolean, allowWrites: boolean) => {
    "use server";
    return submitOAuthConsent(userId, query, accept, canOfferWrites && allowWrites);
  };

  return (
    <OAuthConsentForm
      key={request.query}
      app={{
        name: app.name,
        hadWriteGrant,
        email: session.user.email,
        clientHost: request.clientHost,
        redirectHost: request.redirectHost,
        localRedirect: request.localRedirect,
        permissionKeys: request.permissionKeys.filter(
          (key) => canOfferWrites || key !== "auth.consent.write",
        ),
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
  return (
    <>
      <PublicNavbar locale={locale} searchParams={query} />
      <AuthBackground alt="" />
      <main className="relative z-10 flex min-h-[calc(100svh-4rem)] items-center justify-center px-4 py-8">
        {await consentContent({ locale, params: query })}
      </main>
    </>
  );
}
