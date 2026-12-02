"use client";

import { useState } from "react";
import { submitOAuthConsent } from "~/lib/oauth-consent";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

type ConsentError = "invalidRequest" | "expiredRequest" | "appUnavailable" | "submitFailed";

interface ConsentDetails {
  name: string;
  email: string;
  query: string;
  permissionKeys: string[];
}

type OAuthConsentFormProps = { app: ConsentDetails } | { error: ConsentError };

export function OAuthConsentForm(props: OAuthConsentFormProps) {
  const { t } = useTranslation();
  const [submissionError, setSubmissionError] = useState<ConsentError>();
  const [pending, setPending] = useState(false);
  const error = "error" in props ? props.error : submissionError;

  async function submit(query: string, accept: boolean) {
    if (pending) return;
    setPending(true);
    try {
      const result = await submitOAuthConsent(query, accept);
      if (result) setSubmissionError(result);
    } catch {
      setSubmissionError("submitFailed");
    }
  }

  const app = "app" in props && !error ? props.app : undefined;

  return (
    <section
      aria-labelledby="consent-title"
      className="bg-card text-card-foreground w-full max-w-md space-y-5 rounded-2xl p-5 shadow-2xl sm:p-8"
    >
      <h1 id="consent-title" className="text-2xl font-bold [overflow-wrap:anywhere]">
        {app ? t("auth.consent.title", { app: app.name }) : t("auth.consent.errorTitle")}
      </h1>
      {error && (
        <p role="alert" className="text-muted-foreground text-sm">
          {t(`auth.consent.${error}`)}
        </p>
      )}
      {app && (
        <>
          <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
            {t("auth.consent.account", { email: app.email })}
          </p>
          {app.permissionKeys.length > 0 && (
            <ul className="list-disc space-y-2 pl-5 text-sm">
              {app.permissionKeys.map((key) => (
                <li key={key}>{t(key)}</li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-2 gap-3 pt-2">
            <Button type="button" disabled={pending} onClick={() => void submit(app.query, true)}>
              {t("auth.consent.approve")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => void submit(app.query, false)}
            >
              {t("auth.consent.decline")}
            </Button>
          </div>
          {pending && (
            <p role="status" className="text-muted-foreground text-sm">
              {t("auth.consent.pending")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
