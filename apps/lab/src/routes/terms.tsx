import { createFileRoute, redirect } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import termsSource from "../../content/legal/terms.md?raw";
import { PublicLayout } from "../components/public-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import { Markdown, parseMarkdown } from "../lib/markdown.tsx";
import { TERMS_VERSION } from "../modules/identity/core/models/terms-version.ts";
import {
  termsLoginReturn,
  termsReturnSearch,
} from "../modules/identity/core/rules/terms-return.ts";
import { authClient } from "../modules/identity/presentation/auth-client.ts";
import { getSession } from "../modules/identity/presentation/auth.functions.ts";
import { acceptCurrentTerms } from "../modules/privacy/presentation/privacy.functions.ts";

export const Route = createFileRoute("/terms")({
  validateSearch: termsReturnSearch,
  beforeLoad: async ({ search }) => {
    const session = await getSession();
    if (!session)
      throw redirect({
        to: "/login",
        search: { redirect: termsLoginReturn(search.redirect), error: "" },
      });
    return { session };
  },
  head: () => ({ meta: [{ title: "Accept the terms | openJII Lab" }] }),
  component: Terms,
});
function Terms() {
  const { redirect } = Route.useSearch();
  const { data, content } = parseMarkdown(termsSource);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(true);
  }, []);
  const [checked, setChecked] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return (
    <PublicLayout>
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-12">
        <h1 className="text-3xl font-semibold">Before you use the register</h1>
        <p>
          Read the terms below. We record the version and time of your acceptance as contract
          evidence. This does not give consent to processing your data or turn on optional
          analytics.
        </p>
        {data.legal_review_status && (
          <p className="rounded-lg border p-4">{data.legal_review_status}</p>
        )}
        <p>
          Terms version {data.version} · Last updated {data.last_updated}
        </p>
        <Markdown>{content}</Markdown>
        <form
          className="space-y-4 rounded-xl border p-6"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!ready || !checked || pending) return;
            setPending(true);
            setError("");
            try {
              await acceptCurrentTerms({ data: { version: TERMS_VERSION } });
              window.location.assign(redirect);
            } catch (reason) {
              setError(reason instanceof Error ? reason.message : "Could not save acceptance");
              setPending(false);
            }
          }}
        >
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              disabled={!ready}
              required
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-1 size-4"
            />
            <span>I accept the Terms of Service, version {TERMS_VERSION}.</span>
          </label>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <Button
            type="submit"
            className="transition-none"
            disabled={!ready || !checked || pending}
            isLoading={pending}
          >
            Accept and continue
          </Button>
          <p className="text-sm">
            You can{" "}
            <a href="/account" className="underline">
              download your data or request account closure
            </a>{" "}
            without accepting.
          </p>
          <Button
            type="button"
            variant="ghost"
            className="transition-none"
            disabled={!ready}
            onClick={async () => {
              await authClient.signOut();
              window.location.assign("/login");
            }}
          >
            Sign out
          </Button>
        </form>
      </main>
    </PublicLayout>
  );
}
