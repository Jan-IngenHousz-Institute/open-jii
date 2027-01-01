import { useEffect, useState } from "react";
import { AUTH_REQUEST_TIMEOUT_MS } from "~/features/auth/services/auth-request-timeout";
import { getContentfulClient } from "~/shared/api/contentful-client";
import { getEnvVar } from "~/shared/stores/environment-store";
import type { CtfRichTextProps } from "~/shared/ui/ctf-rich-text";

import {
  isLocalTermsOrigin,
  LOCAL_TERMS_VERSION,
  termsVersionOf,
} from "@repo/api/domains/user/terms-version";

interface Terms {
  version: string;
  json: CtfRichTextProps["json"] | null;
}

async function loadTerms(locale: string, signal: AbortSignal): Promise<Terms> {
  const client = getContentfulClient();
  if (!client && isLocalTermsOrigin(getEnvVar("BACKEND_URI"))) {
    return { version: LOCAL_TERMS_VERSION, json: null };
  }
  const result = await client?.pageTermsAndConditions(
    { locale, preview: false },
    undefined,
    signal,
  );
  const entry = result?.pageTermsAndConditionsCollection?.items[0];
  const version = termsVersionOf(entry?.sys, locale);
  if (!version || !entry?.content?.json) throw new Error("Missing published terms");
  return { version, json: entry.content.json };
}

// Keep one publication for the life of this form, including email verification and retries.
export function useRegistrationTerms(language: string) {
  const [locale] = useState(language);
  const [terms, setTerms] = useState<Terms | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setFailed(true);
    }, AUTH_REQUEST_TIMEOUT_MS);
    void loadTerms(locale, controller.signal).then(
      (data) => {
        clearTimeout(timeout);
        if (!controller.signal.aborted) setTerms(data);
      },
      () => {
        clearTimeout(timeout);
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [locale, attempt]);

  function retry() {
    setFailed(false);
    setAttempt((n) => n + 1);
  }
  return { terms, failed, retry };
}
