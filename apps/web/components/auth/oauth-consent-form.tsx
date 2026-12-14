"use client";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { submitOAuthConsent } from "~/app/actions/oauth-consent";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";

type ConsentError =
  | "invalidRequest"
  | "expiredRequest"
  | "appUnavailable"
  | "accountChanged"
  | "submitFailed";

interface ConsentDetails {
  name: string;
  hadWriteGrant?: boolean;
  email: string;
  clientHost?: string;
  redirectHost: string;
  localRedirect: boolean;
  permissionKeys: string[];
}

type OAuthConsentFormProps =
  | {
      app: ConsentDetails;
      submitAction: (
        accept: boolean,
        allowWrites: boolean,
      ) => ReturnType<typeof submitOAuthConsent>;
    }
  | { error: ConsentError };

export function OAuthConsentForm(props: OAuthConsentFormProps) {
  const { t } = useTranslation();
  const [submissionError, setSubmissionError] = useState<ConsentError>();
  const [allowWrites, setAllowWrites] = useState(
    "app" in props &&
      !!props.app.hadWriteGrant &&
      props.app.permissionKeys.includes("auth.consent.write"),
  );
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState<"approved" | "declined">();
  const submitStarted = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const error = "error" in props ? props.error : submissionError;

  useEffect(() => {
    if (answer || submissionError) heading.current?.focus();
  }, [answer, submissionError]);

  async function submit(accept: boolean) {
    if (!("submitAction" in props) || submitStarted.current) return;
    submitStarted.current = true;
    setPending(true);
    const result = await props
      .submitAction(accept, accept && allowWrites)
      .catch(() => ({ error: "submitFailed" }) as const);
    if (result.error) {
      setSubmissionError(result.error);
      return;
    }
    flushSync(() => setAnswer(accept ? "approved" : "declined"));
    window.location.assign(result.url);
  }

  const app = "app" in props && !error && !answer ? props.app : undefined;

  return (
    <section
      aria-labelledby="consent-title"
      className="bg-card text-card-foreground w-full max-w-xl space-y-5 rounded-2xl p-5 shadow-2xl sm:p-8"
    >
      <h1
        id="consent-title"
        ref={heading}
        tabIndex={-1}
        className="text-2xl font-bold [overflow-wrap:anywhere]"
      >
        {app
          ? t("auth.consent.title", { app: app.name })
          : t(`auth.consent.${answer ?? "errorTitle"}`)}
      </h1>
      {answer && <p className="text-muted-foreground text-sm">{t("auth.consent.returnToApp")}</p>}
      {error && (
        <p role="alert" className="text-muted-foreground text-sm">
          {t(`auth.consent.${error}`)}
        </p>
      )}
      {app && (
        <>
          <div className="text-muted-foreground space-y-1 text-sm [overflow-wrap:anywhere]">
            <p>{t("auth.consent.unverified")}</p>
            {app.clientHost && <p>{t("auth.consent.appHost", { host: app.clientHost })}</p>}
            {app.redirectHost !== app.clientHost && (
              <p>{t("auth.consent.redirectHost", { host: app.redirectHost })}</p>
            )}
            {app.localRedirect && <p>{t("auth.consent.localRedirect")}</p>}
          </div>
          <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
            {t("auth.consent.account", { email: app.email })}
          </p>
          {app.permissionKeys.length > 0 && (
            <ul className="list-disc space-y-2 pl-5 text-sm">
              {app.permissionKeys
                .filter((key) => key !== "auth.consent.write")
                .map((key) => (
                  <li key={key} className="[overflow-wrap:anywhere]">
                    {key === "auth.consent.read"
                      ? t("auth.consent.share", { app: app.name })
                      : t(key)}
                  </li>
                ))}
            </ul>
          )}
          {app.hadWriteGrant && (
            <p className="text-sm">
              {t(
                app.permissionKeys.includes("auth.consent.write")
                  ? "auth.consent.removeWrites"
                  : "auth.consent.loseWrites",
              )}
            </p>
          )}
          {app.permissionKeys.includes("auth.consent.write") && (
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
              <Checkbox
                checked={allowWrites}
                onCheckedChange={(checked) => setAllowWrites(checked === true)}
                disabled={pending}
                className="mt-0.5"
              />
              <span>
                <span className="block font-medium">{t("auth.consent.allowWrites")}</span>
                {t("auth.consent.changes", { app: app.name })}
              </span>
            </label>
          )}
          <div className="grid grid-cols-2 gap-3 pt-2">
            <Button type="button" disabled={pending} onClick={() => void submit(true)}>
              {t("auth.consent.approve")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => void submit(false)}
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
