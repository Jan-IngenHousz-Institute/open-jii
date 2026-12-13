import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { PublicLayout } from "../components/public-layout.tsx";
import { Button } from "../components/ui/button.tsx";
import { safeReturnTo } from "../modules/identity/core/rules/auth-policy.ts";
import { getOpenjiiReturnState } from "../modules/identity/presentation/auth.functions.ts";
import { continueWithOpenjii } from "../modules/identity/presentation/openjii-signin.ts";
import { SigninError } from "../modules/identity/presentation/signin-error.tsx";
export const Route = createFileRoute("/login_/openjii")({
  validateSearch: (search) => ({
    redirect: safeReturnTo(search.redirect),
    state: typeof search.state === "string" ? search.state : "",
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getOpenjiiReturnState({ data: deps }),
  component: OpenjiiReturn,
});
function OpenjiiReturn() {
  const { redirect, state } = Route.useSearch();
  const ready = Route.useLoaderData();
  const started = useRef(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (started.current || !ready) return;
    started.current = true;
    continueWithOpenjii(redirect, true, state).catch((failure) => {
      setError(
        failure instanceof Error ? failure.message : "openJII sign-in could not be completed.",
      );
    });
  }, [redirect, state, ready]);
  return (
    <PublicLayout showAppLink={false}>
      <main className="mx-auto max-w-md space-y-4 px-4 py-16">
        <h1 className="text-2xl font-semibold">Continue with openJII</h1>
        <p role={error ? "alert" : "status"}>
          {error ? (
            <SigninError message={error} />
          ) : ready ? (
            "Checking your openJII session..."
          ) : (
            "Choose Continue with openJII to sign in."
          )}
        </p>
        {!ready && (
          <Button
            onClick={() =>
              continueWithOpenjii(redirect).catch((failure) =>
                setError(
                  failure instanceof Error ? failure.message : "Sign-in could not be completed.",
                ),
              )
            }
          >
            Continue with openJII
          </Button>
        )}
        {error && (
          <Link to="/login" search={{ redirect, error: "" }} className="underline">
            Return to sign-in
          </Link>
        )}
      </main>
    </PublicLayout>
  );
}
