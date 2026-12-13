import { safeReturnTo } from "../core/rules/auth-policy.ts";

export async function continueWithOpenjii(redirect: string, returning = false, state = "") {
  const response = await fetch("/api/auth/sign-in/openjii", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      redirect: safeReturnTo(redirect),
      returning,
      state,
    }),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.url !== "string")
    throw new Error(
      typeof result?.message === "string"
        ? result.message
        : "openJII sign-in could not be completed. Please try again.",
    );
  window.location.assign(result.url);
}
