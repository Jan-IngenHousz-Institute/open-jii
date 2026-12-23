import { isPublicSiteLaunched } from "@/components/cms/public-home/load-public-home";

import { defaultLocale, isKnownLocale } from "@repo/i18n/config";

// A client error boundary may have replaced the entire page, including its
// server layout. Return only the flag and never cache a draft answer.
export async function GET(request: Request) {
  const locale = new URL(request.url).searchParams.get("locale") ?? "";
  const launched = await isPublicSiteLaunched(isKnownLocale(locale) ? locale : defaultLocale).catch(
    () => false,
  );
  return Response.json(launched, { headers: { "Cache-Control": "private, no-store" } });
}
