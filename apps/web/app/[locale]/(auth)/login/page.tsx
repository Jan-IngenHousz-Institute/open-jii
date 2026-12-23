import { PublicNavbar } from "@/components/navigation/public-navbar";
import type { SearchParamsType } from "@/util/searchParams";
import { getFirstSearchParam } from "@/util/searchParams";
import { AuthBackground } from "~/components/auth/auth-background";
import { AuthHeroSection } from "~/components/auth/auth-hero-section";
import { loadAuthLook } from "~/components/auth/auth-photo";
import { LoginForm } from "~/components/auth/login-form";
import { PublicAuthPage } from "~/components/auth/public-auth-page";
import { TermsAndConditionsDialog } from "~/components/auth/terms-and-conditions-dialog";
import { env } from "~/env";
import { getAuthCallback } from "~/lib/auth-callback";
import { hasOAuthRequestInParams } from "~/lib/oauth-request-url";

import { Toaster } from "@repo/ui/components/toaster";

export default async function LoginPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: SearchParamsType;
}) {
  const { locale } = await props.params;
  const searchParams = await props.searchParams;
  const { callbackUrl } = searchParams;

  // Fetch terms data on the server
  const [termsData, { isLaunched, photo }] = await Promise.all([
    TermsAndConditionsDialog({ locale }),
    loadAuthLook(locale),
  ]);
  const form = (
    <LoginForm
      callbackUrl={getFirstSearchParam(callbackUrl)}
      locale={locale}
      termsData={termsData}
    />
  );

  if (isLaunched) {
    return (
      <>
        <PublicAuthPage
          photo={photo}
          locale={locale}
          documentNavigation={hasOAuthRequestInParams(searchParams, env.NEXT_PUBLIC_BASE_URL)}
          callback={getAuthCallback(getFirstSearchParam(callbackUrl))}
        >
          {form}
        </PublicAuthPage>
        <Toaster />
      </>
    );
  }

  return (
    <>
      {/* Navbar stays sticky on top */}
      <PublicNavbar isAuthPage locale={locale} searchParams={searchParams} />

      <AuthBackground photo={photo} alt="Login background" />

      {/* Foreground content. `svh` and a min height, not `vh` and a fixed one:
          mobile browser chrome makes 100vh taller than the visible viewport. */}
      <div className="relative z-10 flex min-h-[calc(100svh-4rem)] w-full items-center px-4 py-8 sm:px-6 md:py-12">
        <div className="mx-auto w-full max-w-7xl">
          <div className="grid grid-cols-1 items-center gap-10 md:grid-cols-2">
            {/* Login Form */}
            <div className="flex flex-col md:px-10">
              <div className="w-full md:max-w-md">{form}</div>
            </div>

            {/* Right Side Hero Text */}
            <AuthHeroSection locale={locale} />
          </div>
        </div>
      </div>
      <Toaster />
    </>
  );
}
