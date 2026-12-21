"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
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
  hadApiRead?: boolean;
  email: string;
  clientHost?: string;
  redirectHost: string;
  localRedirect: boolean;
  permissionsUnavailable?: boolean;
  permissionKeys: string[];
}

type OAuthConsentFormProps =
  | {
      app: ConsentDetails;
      submitAction: (
        accept: boolean,
        apiRead: boolean,
        apiWrite: boolean,
      ) => ReturnType<typeof submitOAuthConsent>;
    }
  | { error: ConsentError };

export function OAuthConsentForm(props: OAuthConsentFormProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [retrying, startRetry] = useTransition();
  const [submissionError, setSubmissionError] = useState<ConsentError>();
  const [apiWrite, setApiWrite] = useState(false);
  const [apiRead, setApiRead] = useState(false);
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
      .submitAction(accept, accept && apiRead, accept && apiRead && apiWrite)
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
          {app.permissionsUnavailable && (
            <p role="alert" className="text-sm">
              {t("auth.consent.permissionsUnavailable")}
            </p>
          )}
          {app.permissionKeys.length > 0 && (
            <ul className="list-disc space-y-2 pl-5 text-sm">
              {app.permissionKeys
                .filter((key) => key !== "auth.consent.apiRead" && key !== "auth.consent.apiWrite")
                .map((key) => (
                  <li key={key} className="[overflow-wrap:anywhere]">
                    {key === "auth.consent.read"
                      ? t("auth.consent.share", { app: app.name })
                      : t(key)}
                  </li>
                ))}
            </ul>
          )}
          {(app.hadApiRead === true || app.hadWriteGrant === true) && (
            <p className="text-sm">{t("auth.consent.renewApi")}</p>
          )}
          {app.permissionKeys.includes("auth.consent.apiRead") && (
            <label className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
              <Checkbox
                aria-label={t("auth.consent.allowApiRead")}
                aria-describedby="consent-apiRead"
                checked={apiRead}
                onCheckedChange={(checked) => {
                  setApiRead(checked === true);
                  if (checked !== true) setApiWrite(false);
                }}
                disabled={pending}
                className="mt-0.5"
              />
              <span>
                <span className="block font-medium">{t("auth.consent.allowApiRead")}</span>
                <span id="consent-apiRead">{t("auth.consent.apiRead")}</span>
              </span>
            </label>
          )}
          {app.permissionKeys.includes("auth.consent.apiWrite") && (
            <label className="flex items-start gap-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
              <Checkbox
                aria-label={t("auth.consent.allowApiWrite")}
                aria-describedby="consent-apiWrite"
                checked={apiWrite}
                disabled={pending || !apiRead}
                onCheckedChange={(checked) => setApiWrite(checked === true)}
                className="mt-0.5"
              />
              <span>
                <span className="block font-medium">{t("auth.consent.allowApiWrite")}</span>
                <span id="consent-apiWrite">{t("auth.consent.apiWrite")}</span>
              </span>
            </label>
          )}
          <div className="grid grid-cols-2 gap-3 pt-2">
            {app.permissionsUnavailable ? (
              <Button
                type="button"
                disabled={pending || retrying}
                onClick={() => startRetry(() => router.refresh())}
              >
                {t("auth.consent.retry")}
              </Button>
            ) : (
              <Button type="button" disabled={pending} onClick={() => void submit(true)}>
                {t("auth.consent.approve")}
              </Button>
            )}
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
