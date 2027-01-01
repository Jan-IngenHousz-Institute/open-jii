import { draftMode } from "next/headers";
import { getTermsAndConditions } from "~/components/cms/fetch-terms-and-conditions";
import {
  TermsAndConditionsContent,
  TermsAndConditionsTitle,
} from "~/components/cms/terms-and-conditions";
import { env } from "~/env";

import {
  isLocalTermsOrigin,
  LOCAL_TERMS_VERSION,
  termsVersionOf,
} from "@repo/api/domains/user/terms-version";
import { registrationTerms } from "@repo/cms/client";
import initTranslations from "@repo/i18n/server";

interface TermsAndConditionsDialogProps {
  locale: string;
  publishedOnly?: boolean;
}

export async function TermsAndConditionsDialog({
  locale,
  publishedOnly = false,
}: TermsAndConditionsDialogProps) {
  const preview = !publishedOnly && (await draftMode()).isEnabled;

  // Initialize translations for fallback content
  const { t } = await initTranslations({
    locale,
    namespaces: ["common"],
  });

  try {
    const publication = publishedOnly
      ? await registrationTerms(locale, (language) => getTermsAndConditions(language, false, false))
      : null;
    const termsAndConditions = publishedOnly
      ? publication?.entry
      : (await getTermsAndConditions(locale, preview)).pageTermsAndConditionsCollection?.items[0];
    if (!termsAndConditions) throw new Error("Missing terms and conditions");

    return {
      version: publication ? termsVersionOf(termsAndConditions.sys, publication.locale) : null,
      title: (
        <TermsAndConditionsTitle
          termsAndConditions={termsAndConditions}
          locale={publication?.locale ?? locale}
          preview={preview}
        />
      ),
      content: (
        <TermsAndConditionsContent
          termsAndConditions={termsAndConditions}
          locale={publication?.locale ?? locale}
          preview={preview}
        />
      ),
    };
  } catch {
    return {
      version:
        publishedOnly && !env.CONTENTFUL_SPACE_ID && isLocalTermsOrigin(env.NEXT_PUBLIC_API_URL)
          ? LOCAL_TERMS_VERSION
          : null,
      title: t("registration.termsAndConditions"),
      content: (
        <div className="text-muted-foreground space-y-2 text-sm">
          <p>{t("errors.termsUnavailable")}</p>
        </div>
      ),
    };
  }
}
