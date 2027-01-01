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
    const termsQuery = await getTermsAndConditions(locale, preview);
    const termsAndConditions = termsQuery.pageTermsAndConditionsCollection?.items[0];
    if (!termsAndConditions) throw new Error("Missing terms and conditions");

    return {
      version:
        !preview && termsAndConditions.content?.json
          ? termsVersionOf(termsAndConditions.sys, locale)
          : null,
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
  } catch {
    return {
      version: isLocalTermsOrigin(env.NEXT_PUBLIC_API_URL) ? LOCAL_TERMS_VERSION : null,
      title: t("registration.termsAndConditions"),
      content: (
        <div className="text-muted-foreground space-y-2 text-sm">
          <p>{t("errors.termsUnavailable")}</p>
        </div>
      ),
    };
  }
}
