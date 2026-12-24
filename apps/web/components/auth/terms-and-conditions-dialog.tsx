import { draftMode } from "next/headers";
import Link from "next/link";
import { getTermsAndConditions } from "~/components/cms/fetch-terms-and-conditions";
import { hasText } from "~/components/cms/public-home/public-rich-text";
import {
  TermsAndConditionsContent,
  TermsAndConditionsTitle,
} from "~/components/cms/terms-and-conditions";
import { withinTimeLimit } from "~/lib/time-limit";

import initTranslations from "@repo/i18n/server";

interface TermsAndConditionsDialogProps {
  locale: string;
}

export async function TermsAndConditionsDialog({ locale }: TermsAndConditionsDialogProps) {
  const { isEnabled: preview } = await draftMode();

  // Initialize translations for fallback content
  const { t } = await initTranslations({
    locale,
    namespaces: ["common"],
  });

  const termsQuery = await withinTimeLimit(getTermsAndConditions(locale, preview), null);
  const termsAndConditions = termsQuery?.pageTermsAndConditionsCollection?.items[0];
  if (termsAndConditions && hasText(termsAndConditions.content?.json)) {
    return {
      title: (
        <TermsAndConditionsTitle
          termsAndConditions={termsAndConditions}
          locale={locale}
          preview={preview}
        />
      ),
      content: (
        <TermsAndConditionsContent
          termsAndConditions={termsAndConditions}
          locale={locale}
          preview={preview}
        />
      ),
    };
  }

  return {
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
