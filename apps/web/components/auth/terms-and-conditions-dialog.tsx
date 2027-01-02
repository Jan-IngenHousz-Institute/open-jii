import { draftMode } from "next/headers";
import Link from "next/link";
import { getTermsAndConditions } from "~/components/cms/fetch-terms-and-conditions";
import { hasText } from "~/components/cms/public-home/public-rich-text";
import {
  TermsAndConditionsContent,
  TermsAndConditionsTitle,
} from "~/components/cms/terms-and-conditions";
import { env } from "~/env";
import { withinTimeLimit } from "~/lib/time-limit";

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

  const publication = publishedOnly
    ? await withinTimeLimit(
        registrationTerms(locale, (language) => getTermsAndConditions(language, false, false)),
        null,
      )
    : null;
  const termsAndConditions = publishedOnly
    ? publication?.entry
    : (await withinTimeLimit(getTermsAndConditions(locale, preview), null))
        ?.pageTermsAndConditionsCollection?.items[0];
  if (termsAndConditions && hasText(termsAndConditions.content?.json)) {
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
  }

  return {
    version:
      publishedOnly && !env.CONTENTFUL_SPACE_ID && isLocalTermsOrigin(env.NEXT_PUBLIC_API_URL)
        ? LOCAL_TERMS_VERSION
        : null,
    title: t("registration.termsAndConditions"),
    content: (
      <div className="text-muted-foreground space-y-2 text-sm">
        <p>{t("errors.termsUnavailable")}</p>
        <p>
          {/* In a new tab, so that a form being filled in stays as it is. */}
          <Link
            href={`/${locale}/terms-and-conditions`}
            target="_blank"
            className="text-primary underline"
          >
            {t("registration.termsAndConditions")}
          </Link>
        </p>
      </div>
    ),
  };
}
