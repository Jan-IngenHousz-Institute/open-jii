import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";

import { OpenJiiLogo } from "../components/openjii-logo.tsx";
import { PublicLayout } from "../components/public-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../components/ui/card.tsx";
import { Markdown } from "../lib/markdown.tsx";
import { loginCopy } from "../lib/marketing-content.ts";
import { publicMeta } from "../lib/public-meta.ts";
import { loginDestination } from "../modules/identity/core/rules/auth-policy.ts";
import { authClient } from "../modules/identity/presentation/auth-client.ts";
import {
  getLoginProviders,
  getOpenjiiSessionNotice,
  getSession,
} from "../modules/identity/presentation/auth.functions.ts";
import { continueWithOpenjii } from "../modules/identity/presentation/openjii-signin.ts";
import { SigninError } from "../modules/identity/presentation/signin-error.tsx";
export const Route = createFileRoute("/login")({
  validateSearch: (search) => ({
    redirect: typeof search.redirect === "string" ? search.redirect : undefined,
    error: typeof search.error === "string" ? search.error : undefined,
  }),
  beforeLoad: async ({ search }) => {
    const destination = loginDestination(search.redirect);
    if (await getSession()) throw redirect({ href: destination, replace: true });
    return { destination };
  },
  loader: async () => ({
    providers: await getLoginProviders(),
    sessionEnded: await getOpenjiiSessionNotice(),
  }),
  head: () => publicMeta(loginCopy.data.title, loginCopy.data.description, "openJII Lab"),
  component: Login,
});
function Login() {
  const search = Route.useSearch();
  const { destination } = Route.useRouteContext();
  const { providers, sessionEnded } = Route.useLoaderData();
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  return (
    <PublicLayout showAppLink={false}>
      <main className="relative isolate flex items-center justify-center py-12 sm:py-24">
        <div
          aria-hidden="true"
          className="absolute inset-4 -z-10 rounded-3xl bg-linear-135 from-secondary via-background to-accent"
        />
        <Card className="w-full max-w-md rounded-xl border bg-card p-3 shadow-lg sm:p-6">
          <CardHeader>
            <OpenJiiLogo />
            <CardTitle>
              <h1 className="mt-6 text-2xl">{loginCopy.data.heading}</h1>
            </CardTitle>
            <CardDescription>{loginCopy.data.introduction}</CardDescription>
          </CardHeader>
          <CardContent>
            {sessionEnded && (
              <output className="block text-sm">
                Your openJII session ended or could not be checked for an hour. Sign in again to
                continue.
              </output>
            )}
            {(error || search.error) && (
              <p role="alert" className="text-sm text-destructive">
                <SigninError message={error || loginCopy.data.refused} />
              </p>
            )}
            {providers.map((provider) => {
              const name = provider === "github" ? "GitHub" : "openJII";
              return (
                <Button
                  key={provider}
                  className="my-4 w-full"
                  type="button"
                  disabled={pending !== null}
                  onClick={async () => {
                    setError("");
                    setPending(provider);
                    try {
                      const callbacks = {
                        callbackURL: destination,
                        errorCallbackURL: `/login?${new URLSearchParams({ redirect: destination, error: "access_denied" })}`,
                      };
                      if (provider === "openjii") {
                        await continueWithOpenjii(destination);
                        return;
                      }
                      const result = await authClient.signIn.social({
                        provider: "github",
                        ...callbacks,
                      });
                      if (result.error) setError(result.error.message ?? loginCopy.data.startError);
                    } catch (failure) {
                      setError(
                        failure instanceof Error
                          ? failure.message
                          : `${name} ${loginCopy.data.unavailable}`,
                      );
                    } finally {
                      setPending(null);
                    }
                  }}
                >
                  {pending === provider
                    ? `${loginCopy.data.opening} ${name}…`
                    : `${loginCopy.data.continue} ${name}`}
                </Button>
              );
            })}
            <p className="text-sm text-muted-foreground">
              {providers.length ? loginCopy.data.approvedAccount : loginCopy.data.notConfigured}
            </p>
            <Markdown className="mt-6 border-t pt-5 text-sm">{loginCopy.content}</Markdown>
          </CardContent>
        </Card>
      </main>
    </PublicLayout>
  );
}
