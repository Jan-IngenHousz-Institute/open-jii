import { PublicNavbar } from "@/components/navigation/public-navbar";
import { notFound } from "next/navigation";
import { AuthBackground } from "~/components/auth/auth-background";
import { AuthHeroSection } from "~/components/auth/auth-hero-section";
import { loadAuthLook } from "~/components/auth/auth-photo";
import { ErrorContent } from "~/components/auth/error-content";
import { PublicAuthPage } from "~/components/auth/public-auth-page";

export default async function AuthErrorPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ error?: string; error_description?: string }>;
}) {
  const { locale } = await props.params;
  const searchParams = await props.searchParams;

  // Show 404 if error parameter is not present in URL at all
  if (!("error" in searchParams)) {
    notFound();
  }

  const { isLaunched, photo } = await loadAuthLook(locale);
  const content = (
    <ErrorContent
      locale={locale}
      error={searchParams.error}
      errorDescription={searchParams.error_description}
    />
  );

  if (isLaunched) {
    return (
      <PublicAuthPage photo={photo} locale={locale}>
        {content}
      </PublicAuthPage>
    );
  }

  return (
    <>
      {/* Navbar stays sticky on top */}
      <PublicNavbar isAuthPage locale={locale} />

      <AuthBackground photo={photo} alt="Error background" />

      {/* Foreground content; see the note on the login page for `svh`. */}
      <div className="relative z-10 flex min-h-[calc(100svh-4rem)] w-full items-center px-4 py-8 sm:px-6 md:py-12">
        <div className="mx-auto w-full max-w-7xl">
          <div className="grid grid-cols-1 items-center gap-10 md:grid-cols-2">
            {/* Error Content */}
            <div className="flex flex-col md:px-10">
              <div className="w-full md:max-w-md">{content}</div>
            </div>

            {/* Right Side Hero Text */}
            <AuthHeroSection locale={locale} />
          </div>
        </div>
      </div>
    </>
  );
}
